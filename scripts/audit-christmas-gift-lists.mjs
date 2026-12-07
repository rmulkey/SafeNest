#!/usr/bin/env node
/**
 * Fail when the Christmas gift lists break their own rules or turn into copies
 * of each other or of pages already on the site.
 *
 * WHY THIS EXISTS
 * Duplicate product lists are what kept the four original gift guides out of
 * Google's index. Eight lists cut from one catalogue, two per age, are the
 * easiest way to make that mistake again, so this measures both kinds of
 * overlap: which toys a list shares with every other product list on the site,
 * and how much prose it shares with every other post.
 *
 * It also re-checks every pick against live data, because the picks are frozen
 * (scripts/christmas-gift-picks-2026.json) while the catalogue is not: a recall
 * lead or a dead link that appears after selection must stop a publish.
 *
 * Modes:
 *   --picks <file>    the frozen picks JSON; pick rules only
 *   --preview <file>  the seed's dry-run preview: a JSON array of posts shaped
 *                     like the blogPost documents to be written
 *                     ({ slug, title, excerpt, body, relatedReviews: [{ _ref }] });
 *                     entries whose slug is not a Christmas list are ignored
 *   (no flag)         live: the eight published posts, read from Sanity
 *
 *   --expect-reordered  the picks-first layout (expert panel idea 4(a)) is
 *                     required: one picksAtAGlance block before the first pick,
 *                     the selection summary before the first pick, and the
 *                     selection note after the last. Without it, a body still
 *                     in the old order is reported as "not reordered yet".
 *
 * Read-only against Sanity.
 * Usage: node --import tsx scripts/audit-christmas-gift-lists.mjs [--picks f | --preview f] [--expect-reordered]
 */
import { readFileSync } from "node:fs";
import {
  SCORE_DISCLAIMER,
  REVIEW_METHOD_SENTENCE,
  NO_LAB_TESTING_NOTICE,
} from "../src/lib/content/evidence.ts";
import {
  CHRISTMAS_LISTS,
  CHRISTMAS_SLUGS,
  RULES,
  normalizeBrand,
  eligibility,
  selectionNote,
  selectionSummary,
  SELECTION_SUMMARY_LINK_TEXT,
  bodyText,
  removeCanonical,
  shingles,
  jaccard,
  sentences,
  wordCount,
  readOnlyClient,
  loadSelectionData,
} from "./lib/christmas-gift-lists.mjs";

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const picksFile = flag("--picks");
const previewFile = flag("--preview");
const mode = picksFile ? "picks" : previewFile ? "preview" : "live";
const expectReordered = args.includes("--expect-reordered");

const client = await readOnlyClient();
const data = await loadSelectionData(client);
const problems = [];
const refOf = (r) => (typeof r === "string" ? r : r?._ref);

/** slug -> { ids: string[], body?: array } */
const lists = new Map();
if (mode === "picks") {
  const frozen = JSON.parse(readFileSync(picksFile, "utf8"));
  for (const l of frozen.lists ?? []) lists.set(l.slug, { ids: l.picks.map((p) => p._id) });
} else {
  const posts =
    mode === "preview"
      ? [JSON.parse(readFileSync(previewFile, "utf8"))].flat().flatMap((x) => x.posts ?? [x])
      : await client.fetch(
          `*[_type == "blogPost" && slug.current in $slugs && !(_id in path("drafts.**"))]{
             "slug": slug.current, relatedReviews, body
           }`,
          { slugs: CHRISTMAS_SLUGS }
        );
  for (const p of posts) {
    const slug = typeof p.slug === "string" ? p.slug : p.slug?.current;
    if (!CHRISTMAS_SLUGS.includes(slug)) continue;
    lists.set(slug, { ids: (p.relatedReviews ?? []).map(refOf), body: p.body ?? [] });
  }
}

console.log(`mode: ${mode}${picksFile || previewFile ? ` (${picksFile || previewFile})` : ""}`);
console.log(`reviews ${data.reviews.length} · pages compared ${data.pages.length} · other posts ${data.posts.length}\n`);

// ── Pick rules ───────────────────────────────────────────────────────────────
const seenOn = new Map();
for (const list of CHRISTMAS_LISTS) {
  const entry = lists.get(list.slug);
  if (!entry) {
    problems.push(`${list.slug}: missing`);
    continue;
  }
  const { ids } = entry;
  if (ids.length !== RULES.PICKS) problems.push(`${list.slug}: ${ids.length} picks (need exactly ${RULES.PICKS})`);
  const brands = new Map();
  const categories = new Map();
  for (const id of ids) {
    const r = data.reviewsById.get(id);
    if (!r) {
      problems.push(`${list.slug}: pick ${id} does not resolve to a published toyReview (dangling)`);
      continue;
    }
    const e = eligibility(r, list.ageYears, data);
    if (!e.ok) problems.push(`${list.slug}: ${r.slug} is no longer eligible (${e.reason})`);
    const b = normalizeBrand(r.brand) || `none:${r._id}`;
    brands.set(b, (brands.get(b) ?? 0) + 1);
    const c = r.category?.title ?? `none:${r._id}`;
    categories.set(c, (categories.get(c) ?? 0) + 1);
    if (seenOn.has(id)) problems.push(`${r.slug} is on two Christmas lists: ${seenOn.get(id)} and ${list.slug}`);
    else seenOn.set(id, list.slug);
  }
  for (const [b, n] of brands) if (n > RULES.MAX_PER_BRAND) problems.push(`${list.slug}: ${n} picks from ${b} (cap ${RULES.MAX_PER_BRAND})`);
  for (const [c, n] of categories) if (n > RULES.MAX_PER_CATEGORY) problems.push(`${list.slug}: ${n} picks in ${c} (cap ${RULES.MAX_PER_CATEGORY})`);
}

// ── Pick overlap matrix ──────────────────────────────────────────────────────
const short = (slug) => slug.replace(/^christmas-gifts-for-(\d)-year-old-(b|g)\w+$/, "$1$2").toUpperCase();
const compared = [
  ...data.pages,
  ...CHRISTMAS_LISTS.filter((l) => lists.has(l.slug)).map((l) => ({ page: `xmas:${l.slug}`, ids: new Set(lists.get(l.slug).ids) })),
];
const cell = 13;
console.log("picks shared, per Christmas list (cell: shared · shared/7 · shared/larger list)");
console.log(`${"page".padEnd(52)}${CHRISTMAS_LISTS.map((l) => short(l.slug).padEnd(cell)).join("")}`);
let worstOther = { shared: -1 };
let worstXmas = { shared: -1 };
for (const p of compared) {
  let row = p.page.padEnd(52);
  for (const list of CHRISTMAS_LISTS) {
    const ids = lists.get(list.slug)?.ids ?? [];
    if (p.page === `xmas:${list.slug}`) {
      row += "-".padEnd(cell);
      continue;
    }
    const shared = ids.filter((id) => p.ids.has(id)).length;
    const of7 = Math.round((shared / RULES.PICKS) * 100);
    const ofLarger = Math.round((shared / Math.max(ids.length, p.ids.size, 1)) * 100);
    row += `${shared}·${of7}%·${ofLarger}%`.padEnd(cell);
    const isXmas = p.page.startsWith("xmas:");
    const rec = { list: list.slug, page: p.page, shared, of7, ofLarger };
    if (isXmas) {
      if (shared > worstXmas.shared) worstXmas = rec;
      if (shared > 0 && p.page > `xmas:${list.slug}`) problems.push(`${list.slug} shares ${shared} pick(s) with ${p.page} (ceiling 0)`);
    } else {
      if (shared > worstOther.shared || (shared === worstOther.shared && ofLarger > worstOther.ofLarger)) worstOther = rec;
      if (shared > RULES.MAX_SHARED_WITH_OTHER_PAGE) {
        problems.push(`${list.slug} shares ${shared} picks with ${p.page} (ceiling ${RULES.MAX_SHARED_WITH_OTHER_PAGE})`);
      }
    }
  }
  console.log(row);
}
const fmt = (w) => (w.shared < 0 ? "n/a" : `${w.shared} (${w.of7}% of 7, ${w.ofLarger}% of larger) ${w.list} <-> ${w.page}`);
console.log(`\nworst shared with an existing page: ${fmt(worstOther)}  ceiling ${RULES.MAX_SHARED_WITH_OTHER_PAGE}`);
console.log(`worst shared between Christmas lists: ${fmt(worstXmas)}  ceiling 0`);

// ── Copy checks (preview / live) ─────────────────────────────────────────────
if (mode !== "picks") {
  const canonical = [
    SCORE_DISCLAIMER,
    REVIEW_METHOD_SENTENCE,
    NO_LAB_TESTING_NOTICE,
    ...CHRISTMAS_LISTS.map(selectionNote),
    selectionSummary(),
    SELECTION_SUMMARY_LINK_TEXT,
  ];
  const clean = (body) => removeCanonical(bodyText(body), canonical);

  for (const list of CHRISTMAS_LISTS) {
    const entry = lists.get(list.slug);
    if (!entry) continue;
    const pickRefs = (entry.body ?? []).filter((b) => b?._type === "reviewPick").map((b) => refOf(b.review));
    if (pickRefs.length !== RULES.PICKS) problems.push(`${list.slug}: body has ${pickRefs.length} reviewPick blocks (need ${RULES.PICKS})`);
    if (pickRefs.join(",") !== entry.ids.join(",")) {
      problems.push(`${list.slug}: reviewPick refs do not equal relatedReviews in order`);
    }

    // Picks-first layout: the glance box and the one-line summary above the
    // picks, the full selection note below them.
    const body = entry.body ?? [];
    const textOf = (b) => (b?._type === "block" ? (b.children ?? []).map((c) => c?.text ?? "").join("") : "");
    const pickIdx = body.map((b, i) => (b?._type === "reviewPick" ? i : -1)).filter((i) => i >= 0);
    const firstPick = pickIdx[0] ?? -1;
    const lastPick = pickIdx[pickIdx.length - 1] ?? -1;
    const glance = body.map((b, i) => (b?._type === "picksAtAGlance" ? i : -1)).filter((i) => i >= 0);
    const noteIdx = body.findIndex((b) => textOf(b) === selectionNote(list));
    const summaryIdx = body.findIndex((b) => textOf(b).startsWith(selectionSummary()));
    const layout = [];
    if (glance.length !== 1) layout.push(`${glance.length} picksAtAGlance blocks (need 1)`);
    else if (!(glance[0] < firstPick)) layout.push("picksAtAGlance is not before the first pick");
    if (summaryIdx < 0) layout.push("selection summary missing");
    else if (!(summaryIdx < firstPick)) layout.push("selection summary is not before the first pick");
    if (noteIdx < 0) layout.push("selection note missing");
    else if (!(noteIdx > lastPick)) layout.push("selection note is not after the last pick");
    if (layout.length) {
      if (expectReordered) problems.push(`${list.slug}: ${layout.join("; ")}`);
      else console.log(`${list.slug}: not reordered yet (${layout.join("; ")})`);
    } else {
      console.log(`${list.slug}: picks-first layout ok`);
    }
  }

  const texts = [
    ...data.posts.map((p) => ({ name: `blog:${p.slug}`, text: clean(p.body) })),
    ...CHRISTMAS_LISTS.filter((l) => lists.has(l.slug)).map((l) => ({ name: `xmas:${l.slug}`, text: clean(lists.get(l.slug).body) })),
  ].map((t) => ({ ...t, sh: shingles(t.text) }));

  console.log(`\ncopy Jaccard (5-word shingles, canonical strings removed), per Christmas list`);
  console.log(`${"post".padEnd(52)}${CHRISTMAS_LISTS.map((l) => short(l.slug).padEnd(8)).join("")}`);
  let worstPost = { j: -1 };
  let worstPair = { j: -1 };
  for (const t of texts) {
    let row = t.name.padEnd(52);
    for (const list of CHRISTMAS_LISTS) {
      const mine = texts.find((x) => x.name === `xmas:${list.slug}`);
      if (!mine || t.name === mine.name) {
        row += "-".padEnd(8);
        continue;
      }
      const j = jaccard(mine.sh, t.sh);
      row += j.toFixed(3).padEnd(8);
      const rec = { j, list: list.slug, other: t.name };
      if (t.name.startsWith("xmas:")) {
        if (j > worstPair.j) worstPair = rec;
      } else if (j > worstPost.j) worstPost = rec;
      if (j > RULES.MAX_COPY_JACCARD && !(t.name.startsWith("xmas:") && t.name < mine.name)) {
        problems.push(`${list.slug} vs ${t.name}: copy Jaccard ${j.toFixed(3)} (ceiling ${RULES.MAX_COPY_JACCARD})`);
      }
    }
    console.log(row);
  }
  const fj = (w) => (w.j < 0 ? "n/a" : `${w.j.toFixed(3)} ${w.list} <-> ${w.other}`);
  console.log(`\nworst copy Jaccard vs another post: ${fj(worstPost)}  ceiling ${RULES.MAX_COPY_JACCARD}`);
  console.log(`worst copy Jaccard between Christmas lists: ${fj(worstPair)}  ceiling ${RULES.MAX_COPY_JACCARD}`);

  // Long sentences repeated across lists are the template tell even when the
  // overall Jaccard is low.
  const owners = new Map();
  for (const t of texts.filter((x) => x.name.startsWith("xmas:"))) {
    for (const s of new Set(sentences(t.text).filter((s) => wordCount(s) >= RULES.MIN_SHARED_SENTENCE_WORDS).map((s) => s.toLowerCase()))) {
      if (!owners.has(s)) owners.set(s, []);
      owners.get(s).push(t.name);
    }
  }
  let repeated = 0;
  for (const [s, names] of owners) {
    if (names.length < 2) continue;
    repeated++;
    problems.push(`sentence of ${wordCount(s)} words repeated in ${names.join(", ")}: "${s.slice(0, 100)}${s.length > 100 ? "…" : ""}"`);
  }
  console.log(`sentences of ${RULES.MIN_SHARED_SENTENCE_WORDS}+ words shared between Christmas lists: ${repeated}`);
}

if (problems.length) {
  console.log(`\n${problems.length} problem(s):`);
  problems.forEach((p) => console.log(`  - ${p}`));
  process.exit(1);
}
console.log("\n0 problems");
