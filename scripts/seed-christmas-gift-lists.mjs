#!/usr/bin/env node
/**
 * Build, check and (phase C only) publish the eight Christmas gift lists.
 *
 * WHAT IT WRITES
 * One blogPost per list in CHRISTMAS_LISTS (`_id: blog-<slug>`), with the seven
 * frozen picks from scripts/christmas-gift-picks-2026.json as inline reviewPick
 * cards and as relatedReviews, the copy from
 * scripts/christmas-gift-lists-2026.copy.mjs, and one paragraph linking all
 * eight lists from christmas-toy-safety-unwrapping-day.
 *
 * WHY IT CHECKS SO MUCH BEFORE WRITING
 * Sanity is production and the site renders a published post at once. The copy
 * was written per pick, so a pick that has stopped qualifying (a new recall
 * lead, a dead /dp/ link, a renamed product) means the article is wrong, and the
 * only correct response is to stop. Nothing here ever substitutes a pick or
 * relaxes a rule. In order, it aborts unless:
 *   - every pick slug resolves to exactly one published toyReview whose _id is
 *     the one in the picks file (ids are resolved, never built from a slug: a
 *     previous session wrote 15 dangling references that way);
 *   - every pick still passes eligibility(), the brand and category caps, and
 *     the cap on picks shared with any live gift guide or other post;
 *   - every href resolves (static routes, live blog slugs plus the eight new
 *     ones, GIFT_GUIDES, live review slugs; one allowed external host);
 *   - titles, excerpts, the seven reviewPick blocks, findProhibitedClaims, the
 *     2026-12-07 wording rules and the list-splitting rule all pass.
 *
 * MODES
 *   (default)  dry run: builds everything, writes the preview JSON, no writes.
 *   --write    phase C only: createOrReplace each post (keeping any `seasonal`
 *              set by scripts/set-seasonal-windows.mjs), then the cross-link.
 *   --only <slug>   with --write, write that one post and skip the cross-link.
 *   --base <ISO>    publish stamp base; post i gets base minus i minutes. The
 *                   default (now minus 10 minutes) is printed so a later run
 *                   can reuse it. A stamp in the future hides a post from
 *                   /blog, the homepage and the sitemap, so one is refused.
 *   --preview-out <path>   default /tmp/christmas-gift-lists-2026.preview.json
 *
 * Run: set -a; . /Users/mulkeyr/SafetyNest/.env.local; set +a
 *      node --import tsx scripts/seed-christmas-gift-lists.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import {
  SCORE_DISCLAIMER,
  REVIEW_METHOD_SENTENCE,
  NO_LAB_TESTING_NOTICE,
  findProhibitedClaims,
} from "../src/lib/content/evidence.ts";
import { GIFT_GUIDES } from "../src/lib/seo/gift-guides.ts";
import {
  CHRISTMAS_LISTS,
  CHRISTMAS_SLUGS,
  RULES,
  normalizeBrand,
  eligibility,
  selectionNote,
  bodyText,
  sentences,
  wordCount,
  readOnlyClient,
  loadSelectionData,
} from "./lib/christmas-gift-lists.mjs";
import { createPortableText, assertDoesNotSplitList } from "./lib/portable-text.mjs";
import { COPY, CROSS_LINK_TEXT } from "./christmas-gift-lists-2026.copy.mjs";

const AUTHOR = "Rodrigo & Vanessa Mulkey";
const MAX_TITLE = 60;
const MAX_EXCERPT = 160;
const PICKS_FILE = new URL("./christmas-gift-picks-2026.json", import.meta.url);

const CROSS_LINK = {
  slug: "christmas-toy-safety-unwrapping-day",
  xlinkKey: "xlink-christmas-gift-lists",
  anchorStartsWith: "If there is still shopping to do",
  position: "after",
};

/** Routes that exist in src/app with no slug, as listed by the holiday seed. */
const STATIC_ROUTES = new Set([
  "/", "/about", "/best-toys", "/blog", "/categories", "/contact", "/gift-guides",
  "/guides", "/privacy", "/recalls", "/reviews", "/terms", "/transparency",
]);
const ALLOWED_EXTERNAL = new Set(["https://www.cpsc.gov/Recalls"]);

/**
 * Wording the 2026-12-07 grammar review found live and the text guards miss:
 * safety verdicts, testing claims, standards claims, the decision panel's
 * "Best for" row, and British spellings. Checked on the authored copy only;
 * the imported constants are canonical and NO_LAB_TESTING_NOTICE says "tested"
 * correctly, in the negative.
 */
const WORDING_RULES = [
  [/\bsafe(ly|r|st)?\b/i, 'calls a toy or list "safe" (G-05, G-07)'],
  [/\btest(ed|ing|s)?\b/i, "mentions testing (G-03)"],
  [/\bsafety-scored\b/i, '"safety-scored" (G-04)'],
  [/\b(recognized|recognised) standards\b|\byears of evaluating\b/i, "implies standards work or expertise (G-02, G-06)"],
  [/\bbest for\b/i, '"Best for" pattern (G-10)'],
  [/\b(labell\w*|colour\w*|mould\w*|travell\w*|catalogue\w*|favourit\w*|centre\w*|grey|organis\w*|recognis\w*|realis\w*|behaviour\w*|judgement)\b/i, "British spelling (G-12)"],
];

/** Blurbs and practical notes describe toys; these words would gender them. */
const GENDERED = /\b(boys?|girls?|sons?|daughters?|he|she|him|her|his|hers|brother|sister)\b/i;

const BLURB_WORDS = [45, 95];
const BLURB_SENTENCES = [2, 4];

// ─── Arguments ────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  if (i < 0) return undefined;
  const v = args[i + 1];
  if (!v || v.startsWith("--")) throw new Error(`${name} needs a value`);
  return v;
};
const WRITE = args.includes("--write");
const ONLY = flag("--only");
const BASE_ARG = flag("--base");
const PREVIEW_OUT = flag("--preview-out") ?? "/tmp/christmas-gift-lists-2026.preview.json";

// ─── Helpers ──────────────────────────────────────────────────────────────────

const problems = [];
const fail = (msg) => problems.push(msg);

function abortIfProblems(stage) {
  if (!problems.length) return;
  console.error(`\n✗ ${stage}: ${problems.length} problem(s)`);
  problems.forEach((p) => console.error(`    ${p}`));
  throw new Error(`refusing to continue (${stage})`);
}

/** Text of marker copy with markers and link syntax removed. */
function plain(src) {
  return src
    .split("\n")
    .map((l) => l.trim().replace(/^(P|BULLET):\s*/, ""))
    .filter(Boolean)
    .join("\n")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
}

function publishBase() {
  const base = BASE_ARG ? new Date(BASE_ARG) : new Date(Date.now() - 10 * 60 * 1000);
  if (Number.isNaN(base.getTime())) throw new Error(`--base is not a date: ${BASE_ARG}`);
  if (base.getTime() > Date.now()) {
    throw new Error(`--base ${base.toISOString()} is in the future; the posts would be hidden until then`);
  }
  return base;
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  if (!process.env.SANITY_API_TOKEN) throw new Error("SANITY_API_TOKEN is not set");
  if (ONLY && !WRITE) throw new Error("--only applies to --write runs");
  if (ONLY && !CHRISTMAS_SLUGS.includes(ONLY)) throw new Error(`--only ${ONLY} is not a Christmas list slug`);
  console.log(`mode: ${WRITE ? `WRITE${ONLY ? ` (only ${ONLY})` : ""}` : "dry run (no writes)"}`);

  // 1. Frozen picks and copy line up with the list config.
  const frozen = JSON.parse(readFileSync(PICKS_FILE, "utf8"));
  const frozenBySlug = new Map((frozen.lists ?? []).map((l) => [l.slug, l]));
  if (frozenBySlug.size !== CHRISTMAS_LISTS.length) fail(`picks file has ${frozenBySlug.size} lists, expected ${CHRISTMAS_LISTS.length}`);
  for (const list of CHRISTMAS_LISTS) {
    const fl = frozenBySlug.get(list.slug);
    const copy = COPY[list.slug];
    if (!fl) { fail(`${list.slug}: missing from picks file`); continue; }
    if (!copy) { fail(`${list.slug}: missing from COPY`); continue; }
    if (fl.picks.length !== RULES.PICKS) fail(`${list.slug}: ${fl.picks.length} picks in the picks file`);
    const pickSlugs = fl.picks.map((p) => p.slug).sort().join(",");
    const copySlugs = Object.keys(copy.picks).sort().join(",");
    if (pickSlugs !== copySlugs) fail(`${list.slug}: COPY blurbs do not match the frozen picks`);
  }
  for (const slug of Object.keys(COPY)) if (!CHRISTMAS_SLUGS.includes(slug)) fail(`COPY has an unknown list ${slug}`);
  abortIfProblems("picks file and copy");

  // 2. Resolve every pick by slug; the _id must be the frozen one.
  const client = await readOnlyClient();
  const allPicks = CHRISTMAS_LISTS.flatMap((l) => frozenBySlug.get(l.slug).picks);
  const resolved = await client.fetch(
    `*[_type=="toyReview" && slug.current in $slugs]{_id, "slug": slug.current, productName}`,
    { slugs: allPicks.map((p) => p.slug) }
  );
  for (const p of allPicks) {
    const hits = resolved.filter((r) => r.slug === p.slug);
    if (hits.length !== 1) fail(`${p.slug}: resolves to ${hits.length} published reviews (need exactly 1)`);
    else if (hits[0]._id !== p._id) fail(`${p.slug}: resolves to ${hits[0]._id}, picks file says ${p._id}`);
    else if (hits[0].productName !== p.productName) {
      fail(`${p.slug}: product renamed to "${hits[0].productName}"; the copy was written for "${p.productName}"`);
    }
  }
  abortIfProblems("resolving picks");
  console.log(`picks resolved by slug: ${allPicks.length}, every _id matches the picks file`);

  // 3. Re-check every rule against live data.
  const data = await loadSelectionData(client);
  const seen = new Map();
  for (const list of CHRISTMAS_LISTS) {
    const ids = frozenBySlug.get(list.slug).picks.map((p) => p._id);
    const brands = new Map();
    const categories = new Map();
    for (const id of ids) {
      const r = data.reviewsById.get(id);
      if (!r) { fail(`${list.slug}: ${id} is not a published review`); continue; }
      const e = eligibility(r, list.ageYears, data);
      if (!e.ok) fail(`${list.slug}: ${r.slug} no longer eligible (${e.reason})`);
      const b = normalizeBrand(r.brand) || `none:${id}`;
      brands.set(b, (brands.get(b) ?? 0) + 1);
      const c = r.category?.title ?? `none:${id}`;
      categories.set(c, (categories.get(c) ?? 0) + 1);
      if (seen.has(id)) fail(`${r.slug} is on ${seen.get(id)} and ${list.slug}`);
      seen.set(id, list.slug);
    }
    for (const [b, n] of brands) if (n > RULES.MAX_PER_BRAND) fail(`${list.slug}: ${n} picks from ${b}`);
    for (const [c, n] of categories) if (n > RULES.MAX_PER_CATEGORY) fail(`${list.slug}: ${n} picks in ${c}`);
    for (const page of data.pages) {
      const shared = ids.filter((id) => page.ids.has(id)).length;
      if (shared > RULES.MAX_SHARED_WITH_OTHER_PAGE) fail(`${list.slug}: shares ${shared} picks with ${page.page}`);
    }
  }
  abortIfProblems("live rule re-check");
  console.log(`live re-check: eligibility, brand/category caps and shared-pick caps pass (${data.pages.length} pages compared)`);

  // 4. Copy rules on the authored strings.
  const excerpts = new Set();
  for (const list of CHRISTMAS_LISTS) {
    const copy = COPY[list.slug];
    const singular = list.audience === "boys" ? "boy" : "girl";
    if (list.title.length > MAX_TITLE) fail(`${list.slug}: title is ${list.title.length} chars`);
    if (copy.excerpt.length > MAX_EXCERPT) fail(`${list.slug}: excerpt is ${copy.excerpt.length} chars`);
    if (excerpts.has(copy.excerpt)) fail(`${list.slug}: excerpt repeats another list's`);
    excerpts.add(copy.excerpt);
    if (!copy.excerpt.includes(`${list.ageYears}-year-old ${singular}`)) {
      fail(`${list.slug}: excerpt does not name "${list.ageYears}-year-old ${singular}"`);
    }
    const fields = [
      ["title", list.title],
      ["excerpt", copy.excerpt],
      ["intro", plain(copy.intro)],
      ["siblingPointer", plain(copy.siblingPointer)],
      ["beforeTheTree", plain(copy.beforeTheTree)],
      ["closing", plain(copy.closing)],
      ...Object.entries(copy.picks).map(([slug, t]) => [`pick ${slug}`, plain(t)]),
    ];
    for (const [name, text] of fields) {
      for (const [re, why] of WORDING_RULES) {
        const m = text.match(re);
        if (m) fail(`${list.slug} ${name}: "${m[0]}" ${why}`);
      }
    }
    for (const [name, text] of [["beforeTheTree", plain(copy.beforeTheTree)], ...Object.entries(copy.picks).map(([s, t]) => [`pick ${s}`, plain(t)])]) {
      const m = text.match(GENDERED);
      if (m) fail(`${list.slug} ${name}: gendered word "${m[0]}" in copy about toys`);
    }
    for (const [slug, t] of Object.entries(copy.picks)) {
      const text = plain(t);
      const w = wordCount(text);
      const s = sentences(text).length;
      if (w < BLURB_WORDS[0] || w > BLURB_WORDS[1]) fail(`${list.slug} pick ${slug}: ${w} words (want ${BLURB_WORDS.join("-")})`);
      if (s < BLURB_SENTENCES[0] || s > BLURB_SENTENCES[1]) fail(`${list.slug} pick ${slug}: ${s} sentences (want ${BLURB_SENTENCES.join("-")})`);
    }
  }
  abortIfProblems("copy rules");

  // 5. Build the documents.
  const base = publishBase();
  const hrefs = new Set();
  const docs = CHRISTMAS_LISTS.map((list, rank) => {
    const copy = COPY[list.slug];
    const picks = frozenBySlug.get(list.slug).picks;
    const pt = createPortableText();
    // Link text is the search phrase, not the full title: the eight titles
    // differ by one digit and one word, and six of them repeated on every list
    // would be the same 10-word "sentences" eight times over.
    const otherAges = CHRISTMAS_LISTS.filter((l) => l.ageYears !== list.ageYears).map((l) => ({
      ...l,
      linkText: `Christmas gifts for ${l.ageYears}-year-old ${l.audience}`,
    }));
    const body = [
      ...pt.toPortableText(copy.intro),
      ...pt.toPortableText("H2: How we chose these seven"),
      ...pt.toPortableText(`P: ${selectionNote(list)}`),
      ...pt.toPortableText(copy.siblingPointer),
    ];
    picks.forEach((p, i) => {
      body.push(...pt.toPortableText(`H3: ${i + 1}. ${p.productName}`));
      body.push({ _type: "reviewPick", _key: `pick${i + 1}`, review: { _type: "reference", _ref: p._id } });
      body.push(...pt.toPortableText(copy.picks[p.slug]));
    });
    body.push(
      ...pt.toPortableText("H2: Before it goes under the tree"),
      ...pt.toPortableText(copy.beforeTheTree),
      ...pt.toPortableText("H2: What our scores are, and are not"),
      ...pt.toPortableText(`P: ${REVIEW_METHOD_SENTENCE} ${NO_LAB_TESTING_NOTICE}`),
      ...pt.toPortableText(`P: ${SCORE_DISCLAIMER}`),
      ...pt.toPortableText("H2: More Christmas lists"),
      ...pt.toPortableText(copy.closing),
      ...pt.toPortableText(otherAges.map((l) => `BULLET: [${l.linkText}](/blog/${l.slug})`).join("\n"))
    );
    pt.hrefs.forEach((h) => hrefs.add(h));
    return {
      _id: `blog-${list.slug}`,
      _type: "blogPost",
      title: list.title,
      slug: { _type: "slug", current: list.slug },
      excerpt: copy.excerpt,
      author: AUTHOR,
      publishedAt: new Date(base.getTime() - rank * 60 * 1000).toISOString(),
      body,
      relatedReviews: picks.map((p, i) => ({ _type: "reference", _ref: p._id, _key: `rel${i + 1}` })),
    };
  });
  const xpt = createPortableText();
  const crossBlock = { ...xpt.toPortableText(`P: ${CROSS_LINK_TEXT}`, "x")[0], _key: CROSS_LINK.xlinkKey };
  xpt.hrefs.forEach((h) => hrefs.add(h));

  // 6. Structural checks on what would be written.
  for (const doc of docs) {
    const slug = doc.slug.current;
    const pickRefs = doc.body.filter((b) => b._type === "reviewPick").map((b) => b.review._ref);
    const relRefs = doc.relatedReviews.map((r) => r._ref);
    if (pickRefs.length !== RULES.PICKS) fail(`${slug}: ${pickRefs.length} reviewPick blocks`);
    if (pickRefs.join(",") !== relRefs.join(",")) fail(`${slug}: reviewPick refs differ from relatedReviews`);
    const text = [doc.title, doc.excerpt, bodyText(doc.body)].join("\n");
    for (const c of findProhibitedClaims(text)) fail(`${slug}: prohibited claim "${c.match}" (${c.reason})`);
    if (!bodyText(doc.body).includes(selectionNote(CHRISTMAS_LISTS.find((l) => l.slug === slug)))) {
      fail(`${slug}: body does not carry selectionNote()`);
    }
    doc.body.forEach((block, i) => {
      const rest = [...doc.body.slice(0, i), ...doc.body.slice(i + 1)];
      try {
        assertDoesNotSplitList(slug, rest, i, block);
      } catch (e) {
        fail(e.message);
      }
    });
  }
  for (const c of findProhibitedClaims(bodyText([crossBlock]))) fail(`cross-link: prohibited claim "${c.match}"`);
  abortIfProblems("document checks");

  // 7. Every href resolves before anything is written.
  const blogSlugs = new Set([...CHRISTMAS_SLUGS, ...(await client.fetch(`*[_type=="blogPost" && defined(slug.current)].slug.current`))]);
  const reviewSlugs = new Set(data.reviews.map((r) => r.slug));
  const guideSlugs = new Set(GIFT_GUIDES.map((g) => g.slug));
  const unresolved = [];
  for (const href of [...hrefs].sort()) {
    if (/^https?:/.test(href)) {
      if (!ALLOWED_EXTERNAL.has(href)) unresolved.push(`${href} (external, not allowed)`);
      continue;
    }
    if (!href.startsWith("/")) { unresolved.push(`${href} (not an absolute path)`); continue; }
    if (STATIC_ROUTES.has(href)) continue;
    const [, kind, slug, extra] = href.match(/^\/([^/]+)\/([^/]+)(.*)$/) ?? [];
    const known = { blog: blogSlugs, "gift-guides": guideSlugs, reviews: reviewSlugs }[kind];
    if (!known || extra) unresolved.push(`${href} (no resolver for this route shape)`);
    else if (!known.has(slug)) unresolved.push(`${href} (no ${kind} page with that slug)`);
  }
  console.log(`link targets: ${hrefs.size} distinct`);
  [...hrefs].sort().forEach((h) => console.log(`  ${h}`));
  if (unresolved.length) {
    unresolved.forEach((u) => fail(`href ${u}`));
    abortIfProblems("href resolution");
  }
  console.log("  all resolve ✓");

  // 8. The cross-link insertion point in the live post, checked without writing.
  const target = await client.fetch(`*[_type=="blogPost" && slug.current==$slug][0]{_id, body}`, { slug: CROSS_LINK.slug });
  if (!target) throw new Error(`no post found for slug "${CROSS_LINK.slug}"; not inventing one`);
  const insertion = crossLinkInsertion(target.body, crossBlock);
  console.log(`cross-link: ${target._id}, after block ${insertion.at} of ${target.body.length} ("${CROSS_LINK.anchorStartsWith}…"), key ${CROSS_LINK.xlinkKey}`);

  // 9. Report and preview.
  console.log(`\npublish base ${base.toISOString()} (post i is stamped base minus i minutes)`);
  console.log(`${"list".padEnd(40)}${"title".padEnd(7)}${"excerpt".padEnd(9)}${"blocks".padEnd(8)}${"words".padEnd(7)}picks`);
  for (const doc of docs) {
    const words = wordCount(bodyText(doc.body));
    console.log(
      `${doc.slug.current.padEnd(40)}${String(doc.title.length).padEnd(7)}${String(doc.excerpt.length).padEnd(9)}` +
        `${String(doc.body.length).padEnd(8)}${String(words).padEnd(7)}${doc.relatedReviews.length}`
    );
  }
  const preview = [
    ...docs,
    {
      slug: CROSS_LINK.slug,
      kind: "cross-link",
      title: "",
      excerpt: "",
      body: [crossBlock],
      relatedReviews: [],
      insertAfterBlockStartingWith: CROSS_LINK.anchorStartsWith,
    },
  ];
  writeFileSync(PREVIEW_OUT, JSON.stringify(preview, null, 2));
  console.log(`\npreview: ${PREVIEW_OUT} (${docs.length} posts + the cross-link block); prohibited claims 0`);

  if (!WRITE) {
    console.log("dry run: nothing written");
    return;
  }
  await write(docs, crossBlock);
}

/** Where the cross-link goes in a post body, after dropping a previous run's copy. */
function crossLinkInsertion(liveBody, block) {
  const body = (liveBody ?? []).filter((b) => b._key !== CROSS_LINK.xlinkKey);
  const at = body.findIndex((b) =>
    (b.children ?? []).map((c) => c.text).join("").startsWith(CROSS_LINK.anchorStartsWith)
  );
  if (at === -1) {
    throw new Error(
      `${CROSS_LINK.slug}: anchor block not found ("${CROSS_LINK.anchorStartsWith}…"). ` +
        `The post was reworded; update the anchor rather than guessing.`
    );
  }
  const insertAt = CROSS_LINK.position === "after" ? at + 1 : at;
  assertDoesNotSplitList(CROSS_LINK.slug, body, insertAt, block);
  return { body, at, insertAt };
}

/** Phase C only. */
async function write(docs, crossBlock) {
  const { createClient } = await import("@sanity/client");
  const writer = createClient({
    projectId: "ofvgjgsi",
    dataset: "production",
    apiVersion: "2024-01-01",
    useCdn: false,
    token: process.env.SANITY_API_TOKEN,
  });
  console.log("");
  for (const doc of docs) {
    if (ONLY && doc.slug.current !== ONLY) continue;
    // createOrReplace writes the whole document; carry over a seasonal window
    // set by set-seasonal-windows.mjs so a re-run does not drop it.
    const existing = await writer.fetch(`*[_id==$id][0]{seasonal}`, { id: doc._id });
    if (existing?.seasonal) doc.seasonal = existing.seasonal;
    await writer.createOrReplace(doc);
    console.log(`✓ wrote ${doc._id} · publishedAt ${doc.publishedAt}${doc.seasonal ? " · seasonal kept" : ""}`);
  }
  if (ONLY) {
    console.log("--only: cross-link not written (it links all eight lists)");
    return;
  }
  const post = await writer.fetch(`*[_type=="blogPost" && slug.current==$slug][0]{_id, body}`, { slug: CROSS_LINK.slug });
  if (!post) throw new Error(`no post found for slug "${CROSS_LINK.slug}"; not inventing one`);
  const { body, insertAt } = crossLinkInsertion(post.body, crossBlock);
  body.splice(insertAt, 0, crossBlock);
  await writer.patch(post._id).set({ body }).commit();
  console.log(`✓ cross-link into ${post._id} at index ${insertAt} of ${body.length} · key ${CROSS_LINK.xlinkKey}`);
  console.log("Next: node scripts/set-seasonal-windows.mjs");
}

main().catch((e) => {
  console.error(`\n${e.message}`);
  process.exit(1);
});
