#!/usr/bin/env node
/**
 * Check the Christmas surfacing links (expert panel idea 3) on a running site.
 *
 *  1. The src registry (src/lib/seo/christmas-lists.ts) equals the scripts
 *     registry (scripts/lib/christmas-gift-lists.mjs): slug, age, audience and
 *     gift guide, in order.
 *  2. Links to the 8 lists from /gift-guides, /gift-guides/gifts-for-3-year-olds,
 *     the Green Toys pick's review and / (split by section). In season: 8, 2,
 *     at least 1, and 8 in the home "Christmas gifts by age" strip. Out of
 *     season: 0 from each of those surfaces.
 *  3. Every review in the sitemap: the "Featured in" line equals what
 *     selectFeaturedIn returns for featuredInQuery (public read-only Sanity) and
 *     the gift-guide membership read from the 7 gift-guide pages on the same
 *     base. Absent exactly when that set is empty; hrefs and titles in order; at
 *     most 4; never "safe gift".
 *  4. Each age gift guide's "Christmas lists for this age" line holds exactly
 *     christmasListsForGiftGuide; the other guides have none.
 *
 * Text is compared whitespace-normalised. Read-only.
 * Usage: node --import tsx scripts/verify-christmas-surfacing.mjs <base>
 */
import { CHRISTMAS_LISTS as SCRIPT_LISTS } from "./lib/christmas-gift-lists.mjs";
import { visible, normalize, resolveStreamed, anchors } from "./lib/rendered-html.mjs";
import {
  CHRISTMAS_LISTS,
  CHRISTMAS_LIST_SLUGS,
  FEATURED_IN_CAP,
  christmasListsForGiftGuide,
  christmasListsInSeason,
  selectFeaturedIn,
} from "../src/lib/seo/christmas-lists.ts";
import { featuredInQuery, christmasListTitlesQuery } from "../src/lib/sanity/queries.ts";
import { GIFT_GUIDES } from "../src/lib/seo/gift-guides.ts";

const base = (process.argv.slice(2).find((a) => /^https?:\/\//.test(a)) ?? "").replace(/\/+$/, "");
if (!base) {
  console.error("usage: verify-christmas-surfacing.mjs <base>");
  process.exit(2);
}

const problems = [];
const now = new Date();
const inSeason = christmasListsInSeason(now);
console.log(`base ${base} · ${now.toISOString()} · Christmas season ${inSeason ? "open" : "closed"}\n`);

// ── 1. Registries agree ──────────────────────────────────────────────────────
const a = CHRISTMAS_LISTS.map((l) => [l.slug, l.ageYears, l.audience, l.giftGuideSlug].join("|"));
const b = SCRIPT_LISTS.map((l) => [l.slug, l.ageYears, l.audience, l.guideSlug].join("|"));
if (a.join(",") !== b.join(",")) problems.push(`src CHRISTMAS_LISTS differs from scripts/lib CHRISTMAS_LISTS:\n    src     ${a.join(", ")}\n    scripts ${b.join(", ")}`);
else console.log(`registries agree (${a.length} lists)`);

// ── Shared fetch helpers ─────────────────────────────────────────────────────
const { createClient } = await import("@sanity/client");
const sanity = createClient({
  projectId: "ofvgjgsi",
  dataset: "production",
  apiVersion: "2024-01-01",
  useCdn: false,
  perspective: "published",
});

async function page(path) {
  const res = await fetch(`${base}${path}`, { redirect: "manual" });
  const html = resolveStreamed(await res.text());
  if (res.status !== 200) problems.push(`${path}: HTTP ${res.status}`);
  return html;
}
const pathOf = (href) => {
  try {
    const u = new URL(href, base);
    if (u.origin !== new URL(base).origin) return null;
    return u.pathname.replace(/\/+$/, "") || "/";
  } catch {
    return null;
  }
};
const LIST_PATHS = CHRISTMAS_LIST_SLUGS.map((s) => `/blog/${s}`);
const listLinks = (html) => anchors(html).filter((x) => LIST_PATHS.includes(pathOf(x.href)));

/** Innermost <section> around each offset, with that section's first <h2> text. */
function sectionAt(html) {
  const spans = [];
  const stack = [];
  for (const m of html.matchAll(/<section\b[^>]*>|<\/section>/gi)) {
    if (m[0][1] === "/") {
      const start = stack.pop();
      if (start !== undefined) spans.push({ start, end: m.index });
    } else stack.push(m.index);
  }
  return (offset) => {
    const s = spans.filter((x) => x.start <= offset && offset < x.end).sort((p, q) => q.start - p.start)[0];
    if (!s) return "(no section)";
    const h2 = html.slice(s.start, s.end).match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/i);
    return h2 ? visible(h2[1]) : "(section without h2)";
  };
}

// ── 2. Link counts ───────────────────────────────────────────────────────────
const surfaces = [
  { path: "/gift-guides", want: 8 },
  { path: "/gift-guides/gifts-for-3-year-olds", want: 2 },
  { path: "/reviews/green-toys-rescue-boat-and-helicopter", want: 1, atLeast: true },
  { path: "/", want: 8, strip: true },
];
console.log("\nlinks to the 8 lists (total · distinct)");
for (const s of surfaces) {
  const html = await page(s.path);
  const links = listLinks(html);
  const distinct = new Set(links.map((x) => pathOf(x.href))).size;
  console.log(`  ${s.path.padEnd(50)} ${links.length} · ${distinct}`);
  let measured = distinct;
  if (s.strip) {
    const where = sectionAt(html);
    const bySection = new Map();
    for (const l of links) {
      const h = where(l.index);
      bySection.set(h, [...(bySection.get(h) ?? []), pathOf(l.href)]);
    }
    for (const [h, paths] of bySection) console.log(`      ${JSON.stringify(h)}: ${paths.length} · ${new Set(paths).size}`);
    const stripHeading = [...bySection.keys()].find((h) => /gifts by age|gift guides by age/i.test(h));
    measured = stripHeading ? new Set(bySection.get(stripHeading)).size : 0;
    console.log(`      strip distinct: ${measured}`);
  }
  if (inSeason) {
    const ok = s.atLeast ? measured >= s.want : measured === s.want;
    if (!ok) problems.push(`${s.path}: ${measured} distinct list links${s.strip ? " in the gift strip" : ""} (need ${s.atLeast ? "at least " : ""}${s.want})`);
  } else if (measured !== 0) {
    problems.push(`${s.path}: ${measured} list links out of season (need 0)`);
  }
}

// ── 4. Age gift guide lines (and gift-guide membership for 3) ────────────────
const storedTitles = await sanity.fetch(christmasListTitlesQuery, { slugs: CHRISTMAS_LIST_SLUGS });
const membership = new Map(); // review slug -> [{ slug, title }] in GIFT_GUIDES order
console.log("\ngift guide Christmas lines");
for (const guide of GIFT_GUIDES) {
  const html = await page(`/gift-guides/${guide.slug}`);
  const reviewSlugs = new Set(
    anchors(html)
      .map((x) => pathOf(x.href)?.match(/^\/reviews\/([^/]+)$/)?.[1])
      .filter(Boolean)
  );
  for (const r of reviewSlugs) membership.set(r, [...(membership.get(r) ?? []), { slug: guide.slug, title: guide.title }]);
  const lines = [...html.matchAll(/<p\b[^>]*data-christmas-lists[^>]*>([\s\S]*?)<\/p>/gi)];
  const expected = christmasListsForGiftGuide(guide.slug, storedTitles, now);
  const got = lines.flatMap((m) => anchors(m[1]).map((x) => pathOf(x.href)));
  const gotText = lines.map((m) => visible(m[1])).join(" | ");
  const want = expected.map((l) => `/blog/${l.slug}`);
  console.log(`  ${guide.slug.padEnd(30)} ${got.length} link(s)${gotText ? `: ${gotText}` : ""}`);
  if (expected.length === 0 && lines.length) problems.push(`/gift-guides/${guide.slug}: has a Christmas lists line (need none)`);
  if (got.join(",") !== want.join(",")) problems.push(`/gift-guides/${guide.slug}: Christmas line links ${got.join(", ") || "none"} (need ${want.join(", ") || "none"})`);
  for (const l of expected) {
    if (!gotText.includes(normalize(l.title))) problems.push(`/gift-guides/${guide.slug}: line lacks the stored title "${l.title}"`);
  }
  if (reviewSlugs.size === 0) problems.push(`/gift-guides/${guide.slug}: no review links (membership would be empty)`);
}

// ── 3. "Featured in" on every review in the sitemap ──────────────────────────
const sitemap = await (await fetch(`${base}/sitemap.xml`)).text();
const reviewSlugs = [...new Set([...sitemap.matchAll(/<loc>[^<]*\/reviews\/([^<\/]+)<\/loc>/g)].map((m) => m[1]))];
const ids = await sanity.fetch(`*[_type == "toyReview" && slug.current in $slugs]{ _id, "slug": slug.current }`, {
  slugs: reviewSlugs,
});
const idBySlug = new Map(ids.map((r) => [r.slug, r._id]));
let featured = 0;
let notFeatured = 0;
const queue = [...reviewSlugs];
async function worker() {
  while (queue.length) {
    const slug = queue.shift();
    const id = idBySlug.get(slug);
    if (!id) {
      problems.push(`/reviews/${slug}: no published toyReview with this slug`);
      continue;
    }
    const refs = await sanity.fetch(featuredInQuery, { id, christmasSlugs: CHRISTMAS_LIST_SLUGS });
    const expected = selectFeaturedIn(
      { christmasLists: refs?.christmasLists, buyingGuides: refs?.buyingGuides, giftGuides: membership.get(slug) ?? [] },
      now
    );
    const html = await page(`/reviews/${slug}`);
    const lines = [...html.matchAll(/<p\b[^>]*data-featured-in[^>]*>([\s\S]*?)<\/p>/gi)];
    const where = `/reviews/${slug}`;
    if (expected.length === 0) {
      notFeatured++;
      if (lines.length) problems.push(`${where}: has a Featured in line, expected none`);
      continue;
    }
    featured++;
    if (lines.length !== 1) {
      problems.push(`${where}: ${lines.length} Featured in lines (need 1: ${expected.map((e) => e.href).join(", ")})`);
      continue;
    }
    const got = anchors(lines[0][1]);
    const gotTexts = [...lines[0][1].matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)].map((m) => visible(m[1]));
    if (got.length > FEATURED_IN_CAP) problems.push(`${where}: ${got.length} Featured in links (cap ${FEATURED_IN_CAP})`);
    if (got.map((x) => pathOf(x.href)).join(",") !== expected.map((e) => e.href).join(",")) {
      problems.push(`${where}: Featured in ${got.map((x) => pathOf(x.href)).join(", ")} (need ${expected.map((e) => e.href).join(", ")})`);
    }
    if (gotTexts.join(" | ") !== expected.map((e) => normalize(e.title)).join(" | ")) {
      problems.push(`${where}: Featured in texts "${gotTexts.join(" | ")}" (need "${expected.map((e) => e.title).join(" | ")}")`);
    }
    if (/safe gift/i.test(visible(lines[0][1]))) problems.push(`${where}: Featured in says "safe gift"`);
  }
}
await Promise.all(Array.from({ length: 6 }, worker));
console.log(`\nFeatured in: ${reviewSlugs.length} reviews in the sitemap · ${featured} featured · ${notFeatured} not featured`);

if (problems.length) {
  console.log(`\n${problems.length} problem(s):`);
  problems.forEach((p) => console.log(`  - ${p}`));
  process.exit(1);
}
console.log("\n0 problems");
