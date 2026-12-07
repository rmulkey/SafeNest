#!/usr/bin/env node
/**
 * Build the owner's worksheet for hand-verifying Amazon product links (panel
 * idea 5). The owner fills it in by hand; scripts/apply-hand-verified-links.mjs
 * then applies it.
 *
 * Rows, in the panel's order:
 *   1-top-impressions  reviews with 10 or more impressions in the --pages export
 *                      (Search Console, page dimension), most impressions first
 *   2-magnet           the nine magnet-toy reviews the panel lists
 *   3-christmas-pick   the remaining picks of the eight Christmas gift lists,
 *                      in list order, then pick order
 * Each review appears once.
 *
 * Reads Sanity only (published perspective). It reads no amazon.com page:
 * Amazon's IP License excludes robots, so every product page is checked by a
 * person. Impressions are used only for ordering and are not written to the
 * worksheet.
 *
 * Fails (exit 1) when a listed slug is missing from Sanity, a review has no
 * single partnerId "amazon" link, or a stored url carries "tag=" (BuyButton
 * appends the tag, so a stored one would double).
 *
 * Usage:
 *   set -a; . ./.env.local; set +a
 *   node --import tsx scripts/make-hand-verified-worksheet.mjs --pages <gsc pages.csv> --out <worksheet.csv>
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { parseCsv, toCsv } from "./lib/csv.mjs";
import {
  CHRISTMAS_LISTS,
  CHRISTMAS_SLUGS,
  readOnlyClient,
} from "./lib/christmas-gift-lists.mjs";
import { WORKSHEET_COLUMNS } from "../src/lib/affiliate/hand-verified.ts";
import { formatAgeRange } from "../src/lib/content/format-age.ts";
import {
  buildSearchFallback,
  isSearchUrl,
} from "../src/lib/affiliate/audit-sanity-links.ts";

/** The magnet-toy reviews listed in the panel report, section 5. */
const MAGNET_REVIEW_SLUGS = [
  "magna-tiles-clear-colors-100pc",
  "magna-tiles-stardust-15pc",
  "magna-tiles-travel-set-55",
  "picassotiles-100-piece-magnetic-tiles",
  "picassotiles-100-piece-race-track",
  "tegu-14-piece-magnetic-blocks",
  "tegu-sunset-24-piece",
  "melissa-and-doug-magnetic-wooden-puzzle-game-set",
  "melissa-and-doug-my-first-daily-magnetic-calendar",
];

const MIN_IMPRESSIONS = 10;
const REVIEW_PAGE_RE = /^https:\/\/safenesttoys\.com\/reviews\/([^/?#]+)\/?$/;

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const pagesFile = flag("--pages");
const outFile = flag("--out");
if (!pagesFile || !outFile) {
  console.error("usage: node --import tsx scripts/make-hand-verified-worksheet.mjs --pages <pages.csv> --out <worksheet.csv>");
  process.exit(2);
}

// Group 1: reviews with enough impressions, most first.
const pages = parseCsv(readFileSync(pagesFile, "utf8"));
for (const col of ["page", "clicks", "impressions"]) {
  if (!pages.header.includes(col)) {
    console.error(`${pagesFile}: no "${col}" column`);
    process.exit(1);
  }
}
const top = pages.rows
  .map((r) => ({
    slug: r.page.match(REVIEW_PAGE_RE)?.[1],
    impressions: Number(r.impressions),
    clicks: Number(r.clicks),
  }))
  .filter((r) => r.slug && Number.isFinite(r.impressions) && r.impressions >= MIN_IMPRESSIONS)
  .sort(
    (a, b) =>
      b.impressions - a.impressions ||
      b.clicks - a.clicks ||
      (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0)
  );

const client = await readOnlyClient();
const reviews = await client.fetch(
  `*[_type == "toyReview"]{ _id, "slug": slug.current, productName, brand, ageRange, affiliateLinks }`
);
const posts = await client.fetch(
  `*[_type == "blogPost" && slug.current in $slugs]{
     "slug": slug.current, "refs": body[_type == "reviewPick"].review._ref
   }`,
  { slugs: CHRISTMAS_SLUGS }
);
const bySlug = new Map(reviews.map((r) => [r.slug, r]));
const byId = new Map(reviews.map((r) => [r._id, r]));
const postBySlug = new Map(posts.map((p) => [p.slug, p]));

const problems = [];
const seen = new Set();
const ordered = []; // { group, slug }
const add = (group, slug) => {
  if (seen.has(slug)) return;
  seen.add(slug);
  ordered.push({ group, slug });
};

for (const r of top) add("1-top-impressions", r.slug);
for (const slug of MAGNET_REVIEW_SLUGS) add("2-magnet", slug);
for (const list of CHRISTMAS_LISTS) {
  const post = postBySlug.get(list.slug);
  if (!post) {
    problems.push(`Christmas list ${list.slug} not found in Sanity`);
    continue;
  }
  for (const ref of post.refs ?? []) {
    const review = byId.get(ref);
    if (!review) {
      problems.push(`${list.slug}: pick ${ref} is not a published review`);
      continue;
    }
    add("3-christmas-pick", review.slug);
  }
}

const rows = [];
for (const { group, slug } of ordered) {
  const review = bySlug.get(slug);
  if (!review) {
    problems.push(`${group}: review ${slug} not found in Sanity`);
    continue;
  }
  const amazon = (review.affiliateLinks ?? []).filter((l) => l?.partnerId === "amazon");
  if (amazon.length !== 1 || !amazon[0].url) {
    problems.push(`${slug}: has ${amazon.length} partnerId "amazon" links with a url, expected 1`);
    continue;
  }
  const url = amazon[0].url;
  if (url.includes("tag=")) {
    problems.push(`${slug}: stored url carries tag= (${url})`);
    continue;
  }
  const brand = (review.brand ?? "").trim();
  const name = review.productName ?? "";
  const prefix = `${brand} `.toLowerCase();
  const model =
    brand && name.toLowerCase().startsWith(prefix) ? name.slice(prefix.length) : name;
  rows.push({
    order: String(rows.length + 1),
    group,
    review_slug: slug,
    review_page: `https://safenesttoys.com/reviews/${slug}`,
    product_name: name,
    brand,
    model_or_variant_from_review: model,
    age_label_from_review: formatAgeRange(review.ageRange?.minMonths, review.ageRange?.maxMonths),
    current_link: url,
    amazon_search_url: isSearchUrl(url) ? url : buildSearchFallback(brand, name),
    asin: "",
    no_exact_listing: "",
    verified_by: "",
    verified_at: "",
    notes: "",
  });
}

if (problems.length) {
  problems.forEach((p) => console.error(`  PROBLEM ${p}`));
  console.error(`ABORT: ${problems.length} problem(s); no worksheet written.`);
  process.exit(1);
}

const out = resolve(outFile);
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, toCsv(WORKSHEET_COLUMNS, rows));
const counts = {};
for (const r of rows) counts[r.group] = (counts[r.group] ?? 0) + 1;
for (const [group, n] of Object.entries(counts)) console.log(`${group}: ${n}`);
console.log(`total: ${rows.length} rows -> ${out}`);
