#!/usr/bin/env node
/**
 * Check that every review page states the recall window it was really searched
 * against, and shows an owner-confirmed past recall where one is on file.
 *
 * WHY
 * The recall sentence is the site's core claim. "No matching CPSC recall was
 * located in CPSC records published from <from> to <to>." is only true for the
 * window the stored search covered, narrowed past any pending lead's date. This
 * recomputes that sentence from Sanity for each review, with the same code the
 * page uses (recallSearchStatement, recallMatchOnFile), and compares it with
 * what the page actually renders.
 *
 * A page fails when:
 *  - any recall sentence on it differs from the expected one;
 *  - it renders fewer than 2 recall sentences while it has buy links (the buy
 *    box and the evidence section), or fewer than 1 otherwise;
 *  - the meta description does not start with the expected sentence, with or
 *    without the product named;
 *  - with an owner-confirmed candidate: "Past CPSC recall on file" is missing,
 *    the candidate has no recall date, notice link or CPSC description, the
 *    page is missing its recall number, notice link or CPSC description, or the
 *    notice comes after the first rel="nofollow sponsored" link;
 *  - without one: "Past CPSC recall on file" appears.
 *
 * It also counts the windows: full-history (stored, from 1973-01-01), nightly
 * (stored, later start), legacy (no stored window; read as the 180 days before
 * recallCheckedAt) and narrowed (the sentence stops short of a pending lead).
 * --expect-full-history fails unless every review's window starts at 1973-01-01.
 *
 * The site reads Sanity through its CDN, so a mismatching page is retried once
 * after 60 seconds. Refuses to run between 04:55 and 05:30 UTC, while the
 * 05:00 cron is rewriting the windows.
 *
 * Read-only.
 * Usage: node --import tsx scripts/verify-recall-windows.mjs [base] [--slugs a,b] [--expect-full-history]
 */
import { createClient } from "@sanity/client";

const {
  RECALL_STATE_PROJECTION,
  FULL_HISTORY_START,
  recordedSearchWindow,
  claimableSearchWindow,
  recallMatchOnFile,
} = await import("../src/lib/recalls/search-window.ts");
const { recallSearchStatement } = await import("../src/lib/content/evidence.ts");

const args = process.argv.slice(2);
const value = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const BASE = (args.find((a) => /^https?:\/\//.test(a)) ?? "https://safenesttoys.com").replace(/\/$/, "");
const SLUGS = value("--slugs")?.split(",").map((s) => s.trim()).filter(Boolean) ?? null;
const EXPECT_FULL = args.includes("--expect-full-history");
const RETRY_MS = 60_000;
const CONCURRENCY = 6;

const now = new Date();
const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
if (minutes >= 4 * 60 + 55 && minutes < 5 * 60 + 30) {
  console.error(`It is ${now.toISOString()}: not run between 04:55 and 05:30 UTC, while the recall cron rewrites the windows.`);
  process.exit(1);
}

const client = createClient({
  projectId: "ofvgjgsi",
  dataset: "production",
  apiVersion: "2024-01-01",
  useCdn: false,
  token: process.env.SANITY_API_TOKEN,
  perspective: "published",
});

const reviews = await client.fetch(
  `*[_type == "toyReview" && !(_id in path("drafts.**"))${SLUGS ? " && slug.current in $slugs" : ""}]{
     _id, "slug": slug.current, productName, hasActiveRecall, affiliateLinks,
     ${RECALL_STATE_PROJECTION}
   } | order(slug asc)`,
  { slugs: SLUGS ?? [] }
);

const MARKERS = ["matching CPSC recall was located", "No recall search has been recorded"];
const HEADING = "Past CPSC recall on file";

const ws = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const decode = (s) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
const escapeAttr = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;");
const count = (hay, needle) => (needle ? hay.split(needle).length - 1 : 0);

function windowSource(r) {
  const rec = recordedSearchWindow(r);
  if (!rec) return "none";
  if (r.recallSearchFrom === rec.from && r.recallSearchTo === rec.to) {
    return rec.from === FULL_HISTORY_START ? "full-history" : "nightly";
  }
  return "legacy";
}

async function checkPage(r) {
  const problems = [];
  const match = recallMatchOnFile(r);
  const expected = recallSearchStatement(r, match);
  const named = recallSearchStatement(r, match, r.productName);
  let html;
  try {
    const res = await fetch(`${BASE}/reviews/${r.slug}`, { redirect: "follow" });
    if (!res.ok) return [`HTTP ${res.status}`];
    html = await res.text();
  } catch (e) {
    return [`fetch failed: ${String(e).slice(0, 80)}`];
  }
  const meta = html.match(/<meta[^>]*name="description"[^>]*>/i)?.[0];
  const description = ws(decode(meta?.match(/content="([^"]*)"/i)?.[1] ?? ""));
  const body = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ");
  const text = ws(decode(body.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, " ")));

  const total = MARKERS.reduce((n, m) => n + count(text, m), 0);
  const exact = count(text, expected);
  if (exact !== total) problems.push(`${total - exact} of ${total} recall sentence(s) differ from "${expected}"`);
  const hasLinks = (r.affiliateLinks?.length ?? 0) > 0;
  const min = hasLinks ? 2 : 1;
  if (total < min) problems.push(`${total} recall sentence(s), expected at least ${min}`);
  if (!(description.startsWith(named) || description.startsWith(expected))) {
    problems.push(`meta description "${description.slice(0, 120)}" does not start with "${expected}"`);
  }

  const past = r.pastRecalls ?? [];
  const headingAt = body.indexOf(HEADING);
  if (past.length) {
    if (headingAt < 0) problems.push(`"${HEADING}" missing with ${past.length} confirmed candidate(s)`);
    for (const p of past) {
      // The notice leaves out a field the candidate lacks, so a confirmed
      // candidate must carry all three for the page to show the whole notice.
      for (const f of ["recallDate", "officialNoticeUrl", "cpscDescription"]) {
        if (!p[f]) problems.push(`confirmed candidate for ${p.recallNumber} has no ${f}`);
      }
      if (!text.includes(`CPSC recall ${p.recallNumber}`)) problems.push(`recall number ${p.recallNumber} missing`);
      if (p.officialNoticeUrl && !body.includes(`href="${escapeAttr(p.officialNoticeUrl)}"`)) problems.push(`notice link ${p.officialNoticeUrl} missing`);
      if (p.cpscDescription && !text.includes(ws(p.cpscDescription))) problems.push(`CPSC description of ${p.recallNumber} missing`);
    }
    const sponsored = body.indexOf('rel="nofollow sponsored');
    if (headingAt >= 0 && sponsored >= 0 && headingAt > sponsored) problems.push("the past-recall notice comes after the first sponsored link");
  } else if (headingAt >= 0) {
    problems.push(`"${HEADING}" shown with no confirmed candidate`);
  }
  return { problems, total };
}

async function runAll(list) {
  const results = new Map();
  let i = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (i < list.length) {
        const r = list[i++];
        const res = await checkPage(r);
        results.set(r._id, Array.isArray(res) ? { problems: res } : res);
      }
    })
  );
  return results;
}

console.log(`verify-recall-windows: ${reviews.length} reviews against ${BASE}${SLUGS ? ` (slugs ${SLUGS.join(",")})` : ""}\n`);
const results = await runAll(reviews);
const retry = reviews.filter((r) => results.get(r._id).problems.length);
if (retry.length) {
  console.log(`${retry.length} page(s) mismatched; retrying once in ${RETRY_MS / 1000} s (the site reads Sanity through its CDN).`);
  await new Promise((res) => setTimeout(res, RETRY_MS));
  for (const [id, res] of await runAll(retry)) results.set(id, res);
}

const tally = { "full-history": 0, nightly: 0, legacy: 0, none: 0 };
let narrowed = 0;
let failed = 0;
console.log("slug | window source | recorded window | claimed window | pending | confirmed | result");
for (const r of reviews) {
  const source = windowSource(r);
  tally[source]++;
  const rec = recordedSearchWindow(r);
  const claim = claimableSearchWindow(r);
  const isNarrowed = Boolean(rec) && (!claim || claim.from !== rec.from || claim.to !== rec.to);
  if (isNarrowed) narrowed++;
  const res = results.get(r._id);
  const problems = [...res.problems];
  if (EXPECT_FULL && rec?.from !== FULL_HISTORY_START) problems.push(`window starts ${rec?.from ?? "nowhere"}, not ${FULL_HISTORY_START}`);
  if (problems.length) failed++;
  console.log(
    `${r.slug} | ${source}${isNarrowed ? " (narrowed)" : ""} | ${rec ? `${rec.from}..${rec.to}` : "-"} | ` +
      `${claim ? `${claim.from}..${claim.to}` : "-"} | ${r.pendingRecalls?.length ?? 0} | ${r.pastRecalls?.length ?? 0} | ` +
      `${problems.length ? `FAIL: ${problems.join("; ")}` : "ok"}`
  );
}

console.log(
  `\nwindows: full-history ${tally["full-history"]}, nightly ${tally.nightly}, legacy ${tally.legacy}, no record ${tally.none}; ` +
    `narrowed by pending candidates ${narrowed}`
);
console.log(failed ? `\nFAILED: ${failed} of ${reviews.length} review(s)` : `\nPASSED: ${reviews.length} review(s)`);
process.exit(failed ? 1 : 0);
