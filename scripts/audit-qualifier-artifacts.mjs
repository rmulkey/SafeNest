/**
 * Run the claim qualifier over every stored assessment and look for artifacts.
 *
 * WHY
 * qualifyClaimText rewrites absolute safety claims into supportable wording by
 * pattern replacement. Overlapping rules can splice mid-word and leave a
 * fragment — a hand-written probe produced "...for ages 6 months and older.nths
 * and up." That particular input is not in the catalogue, so nothing is broken
 * on the live site, but the failure mode is real and a future edit could land on
 * it. This checks every value that actually exists instead of guessing.
 *
 * Flags, per assessment:
 *   - a sentence fragment left at the end or spliced mid-word
 *   - duplicated or orphaned punctuation and doubled spaces
 *   - a prohibited claim that survives qualification
 *   - text the qualifier leaves containing an absolute safety assertion
 *   - a "sentence" with no letters in it, and a stranded age tail such as "+."
 *     or " 1+." (G-01, 2026-12-07). This guard reported 0 while two live reviews
 *     read "...small-parts testing.+." and "...small-parts testing. 1+.": the
 *     punctuation check above only sees two marks with nothing between them.
 *
 * Pros and cons are rendered through qualifyClaimList, so they get the same
 * checks in a second pass.
 *
 * Usage: node --import tsx scripts/audit-qualifier-artifacts.mjs
 */
import { createClient } from "@sanity/client";
import { qualifyClaimList, qualifyClaimText } from "../src/lib/content/qualify-claims.ts";

const client = createClient({
  projectId: "ofvgjgsi",
  dataset: "production",
  apiVersion: "2024-01-01",
  useCdn: false,
});

/** Phrases that must not survive into rendered output. */
const PROHIBITED = [
  "no choking hazard",
  "completely safe",
  "safe from birth",
  "certified safe",
  "proven safe",
  "guaranteed safe",
  "perfectly safe",
];

/** Lowercase word fragments that indicate a mid-word splice. */
const FRAGMENT = /(^|[.!?]\s*)[a-z]{1,4}\s+(and up|and older|months|years)\b/;

const rows = await client.fetch(
  `*[_type == "toyReview"]{
     "slug": slug.current, chokingHazardAssessment, pros, cons } | order(slug asc)`
);

/** Every artifact check, for one rendered string. */
function artifactIssues(once) {
  const issues = [];
  const low = once.toLowerCase();
  for (const p of PROHIBITED) {
    if (low.includes(p)) issues.push(`prohibited phrase survives: "${p}"`);
  }
  if (FRAGMENT.test(once)) issues.push("looks like a mid-word splice fragment");
  if (/\s{2,}/.test(once)) issues.push("doubled whitespace");
  if (/[.!?]\s*[.!?]/.test(once)) issues.push("doubled sentence punctuation");
  if (/\b(\w+)\.\1\b/i.test(once)) issues.push("repeated token across a period");
  // A trailing clause with no verb and no capital start, e.g. "...older.nths and up."
  if (/\.[a-z]{2,6}\s+\w+\.$/.test(once)) issues.push("trailing fragment after a period");
  // "testing. 1+." splits into a piece with no letters. Splitting only at
  // whitespace keeps decimals ("2.5 inches") in one piece.
  for (const piece of once.split(/(?<=[.!?])\s+/)) {
    if (!/[a-z]/i.test(piece)) issues.push(`sentence with no letters: "${piece}"`);
  }
  // "testing.+." has no whitespace to split on, so it needs its own check.
  if (/[.!?]\s*\d*\+\s*[.!?]/.test(once)) issues.push("stranded age fragment");
  return issues;
}

function report(label, src, once, issues) {
  console.log(`\n${label}`);
  console.log(`  stored  : ${src}`);
  console.log(`  rendered: ${once}`);
  issues.forEach((i) => console.log(`  ISSUE   : ${i}`));
}

let assessments = 0;
let problems = 0;
const idemFail = [];

for (const r of rows) {
  const src = r.chokingHazardAssessment;
  if (typeof src !== "string" || !src.trim()) continue;
  assessments++;
  const once = qualifyClaimText(src).text;
  const twice = qualifyClaimText(once).text;
  if (once !== twice) idemFail.push(r.slug);

  const issues = artifactIssues(once);
  if (issues.length) {
    problems++;
    report(r.slug, src, once, issues);
  }
}

let listItems = 0;
let listProblems = 0;
const listIdemFail = [];

for (const r of rows) {
  for (const field of ["pros", "cons"]) {
    const items = Array.isArray(r[field]) ? r[field].filter((i) => typeof i === "string") : [];
    const rendered = qualifyClaimList(items);
    const again = qualifyClaimList(rendered);
    listItems += items.length;
    if (JSON.stringify(rendered) !== JSON.stringify(again)) listIdemFail.push(`${r.slug} ${field}`);
    // qualifyClaimList drops items that qualify to nothing, so pair by content.
    items.forEach((src) => {
      const once = qualifyClaimList([src])[0] ?? "";
      const issues = artifactIssues(once);
      if (issues.length) {
        listProblems++;
        report(`${r.slug} ${field}`, src, once, issues);
      }
    });
  }
}

console.log(`\nchecked ${assessments} stored assessments`);
console.log(`  with artifacts in rendered output : ${problems}`);
console.log(`  non-idempotent                    : ${idemFail.length}${idemFail.length ? " -> " + idemFail.join(", ") : ""}`);
console.log(`checked ${listItems} pros/cons items · with artifacts: ${listProblems}`);
console.log(`  non-idempotent lists              : ${listIdemFail.length}${listIdemFail.length ? " -> " + listIdemFail.join(", ") : ""}`);
const failed = problems + idemFail.length + listProblems + listIdemFail.length;
process.exit(failed > 0 ? 1 : 0);
