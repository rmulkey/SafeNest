#!/usr/bin/env node
/**
 * Guard for the /recalls/data page, its CSV and chart, and the magnet-toy
 * additions (expert panel idea 8).
 *
 * OFFLINE (no flags) fails unless:
 *  - every snapshot notice has exactly one classification row, with no extras;
 *  - every primary and alsoNamed id is in HAZARD_CATEGORIES;
 *  - every flagged row has a flagReason, and every title/hazard mismatch in
 *    the snapshot is flagged;
 *  - monthly and category counts recomputed here from the raw JSON equal what
 *    src/lib/recalls/notice-data.ts returns, and both sum to N;
 *  - buildNoticesCsv() parses back (RFC 4180) to N rows with the exact header,
 *    field for field equal to the snapshot and classification;
 *  - every notice links a cpsc.gov notice page.
 *
 * --live <base> also fails unless:
 *  - /recalls/data is 200, its scope line holds first, last and N, and it links
 *    exactly the snapshot's N distinct CPSC notice URLs;
 *  - the CSV is 200 text/csv and equals buildNoticesCsv();
 *  - the chart is 200 image/png and over 10 KB;
 *  - /recalls links /recalls/data, and the sitemap lists it.
 *  It reports (without failing) snapshot numbers no longer in Sanity and
 *  stored notices newer than the snapshot.
 *
 * --magnets (with --live) also fails unless the nine magnet-toy reviews show
 * the three "After unwrapping" lines and no other review in the sitemap does.
 * If the magnet post has the "Two 2026 recalls of magnetic building cubes"
 * section, its nine review links must each carry exactly the
 * recallSearchStatement(...) computed from the live review fields, and it must
 * link both CPSC notices and /recalls/data. --expect-magnet-post makes the
 * section required. A mismatching post is retried once after 60 s (the site
 * reads Sanity through its CDN).
 *
 * Read-only. Usage:
 *   node --import tsx scripts/audit-cpsc-data.mjs [--live <base>] [--magnets] [--expect-magnet-post]
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseCsv } from "./lib/csv.mjs";
import { decode, normalize, resolveStreamed, visible } from "./lib/rendered-html.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const data = await import("../src/lib/recalls/notice-data.ts");
const { HAZARD_CATEGORIES } = await import("../src/lib/recalls/hazard-categories.ts");
const args = process.argv.slice(2);
const value = (name) => {
  const i = args.indexOf(name);
  const v = i >= 0 ? args[i + 1] : undefined;
  return v && !v.startsWith("--") ? v : undefined;
};
const LIVE = value("--live")?.replace(/\/$/, "");
const MAGNETS = args.includes("--magnets");
const EXPECT_POST = args.includes("--expect-magnet-post");
if (MAGNETS && !LIVE) {
  console.error("--magnets needs --live <base>");
  process.exit(2);
}

const failures = [];
const fail = (msg) => failures.push(msg);
const edition = data.NOTICE_EDITION;
const snap = JSON.parse(readFileSync(join(ROOT, `src/data/cpsc-notices/${edition}.json`), "utf8"));
const cls = JSON.parse(readFileSync(join(ROOT, `src/data/cpsc-notices/${edition}.classification.json`), "utf8"));
const N = snap.notices.length;
const ids = new Set(HAZARD_CATEGORIES.map((c) => c.id));

// ─── Offline: classification is 1:1 and valid ───────────────────────────────
const numbers = snap.notices.map((n) => n.recallNumber);
if (new Set(numbers).size !== N) fail("duplicate recall numbers in the snapshot");
for (const n of snap.notices) {
  const r = cls.rows[n.recallNumber];
  if (!r) {
    fail(`${n.recallNumber}: no classification row`);
    continue;
  }
  if (!ids.has(r.primary)) fail(`${n.recallNumber}: primary "${r.primary}" is not a category`);
  for (const a of r.alsoNamed ?? []) if (!ids.has(a)) fail(`${n.recallNumber}: alsoNamed "${a}" is not a category`);
  if ((r.alsoNamed ?? []).includes(r.primary)) fail(`${n.recallNumber}: primary repeated in alsoNamed`);
  if (!["title", "title+hazard", "notice-page"].includes(r.basis)) fail(`${n.recallNumber}: basis "${r.basis}"`);
  if (r.flag && !r.flagReason?.trim()) fail(`${n.recallNumber}: flagged without flagReason`);
  if (!r.flag && r.flagReason) fail(`${n.recallNumber}: flagReason without flag`);
  if (r.primary === "other" && !r.flag) fail(`${n.recallNumber}: primary "other" must be flagged`);
  if (n.titleHazardMismatch && !r.flag) fail(`${n.recallNumber}: title/hazard mismatch must be flagged`);
  if (n.cpscTitle === null && !r.flag) fail(`${n.recallNumber}: no CPSC record and not flagged`);
  if (!/^https:\/\/(www\.)?cpsc\.gov\/Recalls\//.test(n.cpscUrl ?? "")) fail(`${n.recallNumber}: cpscUrl ${n.cpscUrl}`);
}
for (const k of Object.keys(cls.rows)) if (!numbers.includes(k)) fail(`${k}: classification row for no snapshot notice`);

// ─── Offline: the module's counts equal an independent recount ──────────────
const byMonth = {};
for (const n of snap.notices) byMonth[n.recallDate.slice(0, 7)] = (byMonth[n.recallDate.slice(0, 7)] ?? 0) + 1;
const monthly = data.monthlyCounts();
const monthSum = monthly.reduce((s, m) => s + m.count, 0);
if (monthSum !== N) fail(`monthly counts sum to ${monthSum}, not ${N}`);
for (const m of monthly) if ((byMonth[m.month] ?? 0) !== m.count) fail(`month ${m.month}: module ${m.count}, recount ${byMonth[m.month] ?? 0}`);
for (const k of Object.keys(byMonth)) if (!monthly.some((m) => m.month === k)) fail(`month ${k} missing from monthlyCounts()`);
const sorted = [...snap.notices].map((n) => n.recallDate).sort();
const scope = data.noticeScope();
if (scope.first !== sorted[0] || scope.last !== sorted[N - 1] || scope.count !== N) fail(`noticeScope() ${JSON.stringify(scope)}`);
if (monthly[0].partial !== (sorted[0].slice(8) === "01" ? null : `from ${sorted[0].slice(8)}`)) fail(`first month partial label ${monthly[0].partial}`);

const byCat = {};
for (const r of Object.values(cls.rows)) byCat[r.primary] = (byCat[r.primary] ?? 0) + 1;
const cats = data.categoryCounts();
const catSum = cats.reduce((s, c) => s + c.count, 0);
if (catSum !== N) fail(`category counts sum to ${catSum}, not ${N}`);
for (const c of cats) if ((byCat[c.id] ?? 0) !== c.count) fail(`category ${c.id}: module ${c.count}, recount ${byCat[c.id] ?? 0}`);
for (const k of Object.keys(byCat)) if (!cats.some((c) => c.id === k)) fail(`category ${k} missing from categoryCounts()`);
const order = HAZARD_CATEGORIES.map((c) => c.id);
if (cats.map((c) => order.indexOf(c.id)).some((v, i, a) => i > 0 && v < a[i - 1])) fail("categoryCounts() is not in HAZARD_CATEGORIES order");

// ─── Offline: the CSV round-trips ───────────────────────────────────────────
const csvText = data.buildNoticesCsv();
if (csvText.charCodeAt(0) === 0xfeff) fail("CSV starts with a byte-order mark");
if (csvText.includes("\r\n")) fail("CSV uses CRLF line ends");
if (csvText.split("\n")[0] !== data.CSV_HEADER) fail("CSV header differs from CSV_HEADER");
const parsed = parseCsv(csvText);
if (parsed.header.join(",") !== data.CSV_HEADER) fail(`parsed header ${parsed.header.join(",")}`);
if (parsed.rows.length !== N) fail(`CSV parses to ${parsed.rows.length} rows, not ${N}`);
const snapBy = new Map(snap.notices.map((n) => [n.recallNumber, n]));
const seenCsv = new Set();
for (const row of parsed.rows) {
  const n = snapBy.get(row.recall_number);
  const r = cls.rows[row.recall_number];
  if (!n || !r) {
    fail(`CSV row ${row.recall_number} is not in the snapshot`);
    continue;
  }
  seenCsv.add(row.recall_number);
  const expect = {
    recall_date: n.recallDate,
    cpsc_title: n.cpscTitle ?? "",
    notice_url: n.cpscUrl ?? "",
    primary_hazard: r.primary,
    also_named: (r.alsoNamed ?? []).join(";"),
    classification_basis: r.basis,
    flagged: r.flag ? "yes" : "no",
    flag_reason: r.flagReason ?? "",
  };
  for (const [k, v] of Object.entries(expect)) if (row[k] !== v) fail(`CSV ${row.recall_number} ${k}: ${JSON.stringify(row[k])} != ${JSON.stringify(v)}`);
}
if (seenCsv.size !== N) fail(`CSV covers ${seenCsv.size} distinct notices, not ${N}`);

const flaggedCount = Object.values(cls.rows).filter((r) => r.flag).length;
console.log(`edition ${edition}: N=${N} notices, ${scope.first} to ${scope.last}; CPSC API returned ${snap.cpscNoticesInWindow} for the window`);
console.log(`categories (first-named): ${cats.map((c) => `${c.id} ${c.count}`).join(", ")}`);
console.log(`months: ${monthly.map((m) => `${m.month} ${m.count}${m.partial ? ` (${m.partial})` : ""}`).join(", ")}`);
console.log(`flagged ${flaggedCount}; title/hazard mismatch ${snap.notices.filter((n) => n.titleHazardMismatch).length}; CSV ${parsed.rows.length} rows`);

// ─── Live ───────────────────────────────────────────────────────────────────
async function get(path) {
  const url = /^https?:/.test(path) ? path : `${LIVE}${path}`;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, { headers: { "User-Agent": "SafeNest-cpsc-data-audit" }, redirect: "follow" });
      const buf = Buffer.from(await res.arrayBuffer());
      return { status: res.status, type: res.headers.get("content-type") ?? "", buf, text: buf.toString("utf8") };
    } catch (e) {
      if (attempt === 3) return { status: 0, type: "", buf: Buffer.alloc(0), text: String(e) };
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
}
const hrefs = (html) => [...html.matchAll(/<a\b[^>]*\shref="([^"]*)"/gi)].map((m) => decode(m[1]));

async function readOnlyClient() {
  const { createClient } = await import("@sanity/client");
  return createClient({
    projectId: "ofvgjgsi",
    dataset: "production",
    apiVersion: "2024-01-01",
    useCdn: false,
    token: process.env.SANITY_API_TOKEN || process.env.SANITY_API_WRITE_TOKEN,
    perspective: "published",
  });
}

if (LIVE) {
  const page = await get(data.DATA_PAGE_PATH);
  if (page.status !== 200) fail(`${data.DATA_PAGE_PATH} -> ${page.status}`);
  const html = resolveStreamed(page.text);
  const scopeMatch = html.match(/<p\b[^>]*data-scope-line[^>]*>([\s\S]*?)<\/p>/i);
  if (!scopeMatch) fail("no scope line (data-scope-line)");
  else {
    const raw = scopeMatch[1];
    const text = visible(raw);
    if (!raw.includes(`dateTime="${scope.first}"`) && !raw.includes(`datetime="${scope.first}"`)) fail(`scope line lacks first date ${scope.first}`);
    if (!raw.includes(`dateTime="${scope.last}"`) && !raw.includes(`datetime="${scope.last}"`)) fail(`scope line lacks last date ${scope.last}`);
    if (!text.includes(`: ${N} notices.`)) fail(`scope line lacks ": ${N} notices." (${text})`);
    if (!text.startsWith("CPSC recall notices our sync stored,")) fail(`scope line text: ${text}`);
    if (!text.includes("These are not official totals.")) fail("scope line lacks 'These are not official totals.'");
    console.log(`scope line: ${text}`);
  }
  const cpscLinks = new Set(hrefs(html).filter((h) => /^https:\/\/(www\.)?cpsc\.gov\/Recalls\//.test(h)));
  const expected = new Set(snap.notices.map((n) => n.cpscUrl));
  const missing = [...expected].filter((u) => !cpscLinks.has(u));
  const extra = [...cpscLinks].filter((u) => !expected.has(u));
  if (cpscLinks.size !== N || missing.length || extra.length) fail(`page links ${cpscLinks.size} distinct CPSC notices (need ${N}); missing ${missing.length}, extra ${extra.length}`);
  console.log(`page: ${page.status}, ${cpscLinks.size} distinct cpsc.gov notice links`);
  if (!hrefs(html).includes(data.CSV_PATH)) fail("page does not link the CSV");
  if (!hrefs(html).includes(data.CHART_PATH)) fail("page does not link the chart");
  if (/<iframe\b|embed code:/i.test(html)) fail("page offers an embed");

  const csv = await get(data.CSV_PATH);
  if (csv.status !== 200 || !csv.type.startsWith("text/csv")) fail(`CSV -> ${csv.status} ${csv.type}`);
  if (csv.text !== csvText) fail("served CSV differs from buildNoticesCsv()");
  const liveRows = parseCsv(csv.text).rows.length;
  if (liveRows !== N) fail(`served CSV parses to ${liveRows} rows`);
  console.log(`CSV: ${csv.status} ${csv.type}, ${liveRows} rows, equal to buildNoticesCsv(): ${csv.text === csvText}`);

  const png = await get(data.CHART_PATH);
  const isPng = png.buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (png.status !== 200 || !png.type.startsWith("image/png") || !isPng || png.buf.length <= 10_240) fail(`chart -> ${png.status} ${png.type} ${png.buf.length} bytes`);
  console.log(`chart: ${png.status} ${png.type}, ${png.buf.length} bytes`);

  const recalls = await get("/recalls");
  if (!hrefs(resolveStreamed(recalls.text)).includes(data.DATA_PAGE_PATH)) fail("/recalls does not link /recalls/data");
  const sitemap = await get("/sitemap.xml");
  const locs = [...sitemap.text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
  if (!locs.includes(data.DATA_PAGE_PATH)) fail("sitemap does not list /recalls/data");
  console.log(`/recalls links the page: ${hrefs(resolveStreamed(recalls.text)).includes(data.DATA_PAGE_PATH)}; sitemap lists it: ${locs.includes(data.DATA_PAGE_PATH)}`);

  // Informational: the snapshot against Sanity today.
  try {
    const client = await readOnlyClient();
    const stored = await client.fetch(`*[_type == "recallAlert" && !(_id in path("drafts.**"))]{ cpscRecallNumber, recallDate }`);
    const storedNums = new Set(stored.map((s) => s.cpscRecallNumber));
    const gone = numbers.filter((n) => !storedNums.has(n));
    const newer = stored.filter((s) => s.recallDate > scope.last);
    console.log(`info: ${gone.length} snapshot numbers no longer in Sanity${gone.length ? ` (${gone.join(", ")})` : ""}; ${newer.length} stored notices newer than ${scope.last} (next edition)`);
  } catch (e) {
    console.log(`info: Sanity comparison skipped (${e.message})`);
  }

  if (MAGNETS) {
    const { MAGNET_TOY_REVIEW_IDS, AFTER_UNWRAPPING_MAGNET_CHECK, MAGNET_POST_SLUG } = await import("../src/lib/content/after-unwrapping.ts");
    const { RECALL_STATE_PROJECTION, recallMatchOnFile } = await import("../src/lib/recalls/search-window.ts");
    const { recallSearchStatement } = await import("../src/lib/content/evidence.ts");
    const client = await readOnlyClient();
    const magnetReviews = await client.fetch(
      `*[_id in $ids]{ _id, productName, "slug": slug.current, hasActiveRecall, ${RECALL_STATE_PROJECTION} }`,
      { ids: MAGNET_TOY_REVIEW_IDS }
    );
    if (magnetReviews.length !== MAGNET_TOY_REVIEW_IDS.length) fail(`found ${magnetReviews.length} of ${MAGNET_TOY_REVIEW_IDS.length} magnet-toy reviews`);
    const magnetSlugs = new Set(magnetReviews.map((r) => r.slug));
    const reviewPaths = locs.filter((p) => p.startsWith("/reviews/"));
    const checkText = (t) => AFTER_UNWRAPPING_MAGNET_CHECK.every((line) => t.includes(line));
    const results = [];
    const queue = [...reviewPaths];
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        for (let p; (p = queue.shift()); ) {
          const r = await get(p);
          const text = visible(resolveStreamed(r.text));
          results.push({ p, status: r.status, heading: /After unwrapping/.test(text), lines: checkText(text) });
        }
      })
    );
    let shown = 0;
    for (const r of results) {
      const isMagnet = magnetSlugs.has(r.p.replace("/reviews/", ""));
      if (r.status !== 200) fail(`${r.p} -> ${r.status}`);
      if (isMagnet && !(r.heading && r.lines)) fail(`${r.p}: missing "After unwrapping" or one of its lines`);
      if (!isMagnet && (r.heading || r.lines)) fail(`${r.p}: shows "After unwrapping" but is not a magnet-toy review`);
      if (isMagnet && r.heading && r.lines) shown++;
    }
    for (const s of magnetSlugs) if (!reviewPaths.includes(`/reviews/${s}`)) fail(`/reviews/${s} is not in the sitemap`);
    console.log(`after unwrapping: shown on ${shown} of ${magnetSlugs.size} magnet-toy reviews; ${results.length - shown} other reviews checked, ${results.filter((r) => !magnetSlugs.has(r.p.replace("/reviews/", "")) && r.heading).length} show it`);

    const checkPost = async () => {
      const problems = [];
      const post = await get(`/blog/${MAGNET_POST_SLUG}`);
      if (post.status !== 200) return { present: false, problems: [`magnet post -> ${post.status}`] };
      const postHtml = resolveStreamed(post.text);
      const present = /id="two-2026-recalls-of-magnetic-building-cubes"/.test(postHtml);
      if (!present) return { present, problems };
      const list = postHtml.match(/<ul\b[^>]*data-review-recall-lines[^>]*>([\s\S]*?)<\/ul>/i);
      if (!list) problems.push("section has no recall-lines list");
      const items = list ? [...list[1].matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map((m) => m[1]) : [];
      if (items.length !== MAGNET_TOY_REVIEW_IDS.length) problems.push(`recall-lines list has ${items.length} items, not ${MAGNET_TOY_REVIEW_IDS.length}`);
      const fresh = await client.fetch(
        `*[_id in $ids]{ _id, productName, "slug": slug.current, hasActiveRecall, ${RECALL_STATE_PROJECTION} }`,
        { ids: MAGNET_TOY_REVIEW_IDS }
      );
      for (const r of fresh) {
        const item = items.find((i) => i.includes(`href="/reviews/${r.slug}"`));
        if (!item) {
          problems.push(`no recall line linking /reviews/${r.slug}`);
          continue;
        }
        const line = item.match(/<span\b[^>]*data-recall-line[^>]*>([\s\S]*?)<\/span>/i);
        const expected = recallSearchStatement(r, recallMatchOnFile(r));
        if (!line || normalize(decode(line[1].replace(/<[^>]+>/g, ""))) !== expected) {
          problems.push(`/reviews/${r.slug}: line "${line ? normalize(decode(line[1])) : "(none)"}" != "${expected}"`);
        }
      }
      const postHrefs = hrefs(postHtml);
      for (const n of ["26686", "27076"]) {
        const url = snap.notices.find((x) => x.recallNumber === n)?.cpscUrl;
        if (!url || !postHrefs.includes(url)) problems.push(`post does not link CPSC notice ${n} (${url})`);
      }
      if (!postHrefs.includes(data.DATA_PAGE_PATH)) problems.push("post does not link /recalls/data");
      return { present, problems };
    };
    let res = await checkPost();
    if (res.present && res.problems.length) {
      console.log(`magnet post: ${res.problems.length} problem(s); retrying once in 60 s (CDN)`);
      await new Promise((r) => setTimeout(r, 60_000));
      res = await checkPost();
    }
    if (!res.present) {
      if (EXPECT_POST) fail("magnet post has no 'Two 2026 recalls of magnetic building cubes' section");
      else console.log("magnet post: the 2026 magnetic-cube section is not present yet (not required without --expect-magnet-post)");
      res.problems.forEach(fail);
    } else {
      res.problems.forEach(fail);
      console.log(`magnet post: section present; ${res.problems.length ? "problems above" : "9 recall lines equal recallSearchStatement(), both notices and /recalls/data linked"}`);
    }
  }
}

if (failures.length) {
  failures.forEach((f) => console.log(`  FAIL ${f}`));
  console.log(`\nFAILED: ${failures.length} problem(s)`);
  process.exit(1);
}
console.log(`\nPASSED${LIVE ? ` (${LIVE}${MAGNETS ? ", magnets" : ""})` : " (offline)"}`);
