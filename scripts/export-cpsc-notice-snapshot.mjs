#!/usr/bin/env node
/**
 * Export the CPSC recall notices our sync stored into a dated snapshot that the
 * /recalls/data page, its CSV and its chart are built from (expert panel idea 8).
 *
 * WHY A SNAPSHOT
 * Press and PTA newsletters will quote these numbers, so they must not move
 * nightly; the hazard classification beside the snapshot must stay 1:1 with
 * the notices it covers; and the sync rewrites every recallAlert
 * (createOrReplace), so hand-entered fields in Sanity would be wiped.
 *
 * WHAT IT DOES (read-only against Sanity and CPSC)
 *  1. Reads every published recallAlert (the set "our sync stored").
 *  2. Fetches the CPSC API over the stored first-to-last recall-date window
 *     (fetchCpscRecalls), and any stored number missing from that result singly
 *     by RecallNumber.
 *  3. Writes src/data/cpsc-notices/<edition>.json: each stored notice joined
 *     with its CPSC record. Every CPSC string is copied verbatim; cpscTitle is
 *     null when CPSC has no record.
 *  4. Prints the notices whose stored hazard text differs from CPSC's current
 *     text.
 *
 * Monthly refresh: run with a new --edition, classify the new rows in
 * <edition>.classification.json, run scripts/audit-cpsc-data.mjs, commit.
 *
 * Usage (secrets loaded: set -a; . /Users/mulkeyr/SafetyNest/.env.local; set +a):
 *   node --import tsx scripts/export-cpsc-notice-snapshot.mjs [--edition YYYY-MM] [--force]
 * Refuses to overwrite an existing edition unless --force.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const { fetchCpscRecalls, CPSC_API_BASE } = await import("../src/lib/recalls/cpsc-client.ts");

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const edition = flag("--edition") ?? new Date().toISOString().slice(0, 7);
if (!/^\d{4}-\d{2}$/.test(edition)) {
  console.error(`--edition must be YYYY-MM, got ${edition}`);
  process.exit(2);
}
const out = join(ROOT, "src/data/cpsc-notices", `${edition}.json`);
if (existsSync(out) && !args.includes("--force")) {
  console.error(`${out} exists. Pass --force to overwrite it.`);
  process.exit(2);
}

const SANITY_QUERY = `*[_type == "recallAlert" && !(_id in path("drafts.**"))] | order(recallDate asc, cpscRecallNumber asc) {
  _id, cpscRecallNumber, recallDate, affectedProduct, hazards, recallReason, isResolved,
  officialNoticeUrl, isLikelyChildProduct, syncedAt, "affectedReviews": affectedReviews[]._ref
}`;

const { createClient } = await import("@sanity/client");
const client = createClient({
  projectId: "ofvgjgsi",
  dataset: "production",
  apiVersion: "2024-01-01",
  useCdn: false,
  token: process.env.SANITY_API_TOKEN || process.env.SANITY_API_WRITE_TOKEN,
  perspective: "published",
});

const exportedAt = new Date().toISOString();
const stored = await client.fetch(SANITY_QUERY);
if (!stored.length) {
  console.error("No recallAlert documents found.");
  process.exit(1);
}
const dupes = stored.filter((s, i) => stored.findIndex((t) => t.cpscRecallNumber === s.cpscRecallNumber) !== i);
if (dupes.length) {
  console.error(`Duplicate recall numbers in Sanity: ${dupes.map((d) => d.cpscRecallNumber).join(", ")}`);
  process.exit(1);
}
const first = stored[0].recallDate;
const last = stored[stored.length - 1].recallDate;
console.log(`Sanity: ${stored.length} published recallAlert documents, ${first} to ${last}`);

const window = await fetchCpscRecalls({ since: first, until: last });
if (window.failedWindows.length) {
  console.error(`CPSC fetch failed for ${JSON.stringify(window.failedWindows)}`);
  process.exit(1);
}
const byNumber = new Map();
for (const r of window.records) if (r.RecallNumber) byNumber.set(String(r.RecallNumber), r);
const cpscNoticesInWindow = byNumber.size;
console.log(`CPSC API: ${cpscNoticesInWindow} distinct notices with recall dates ${first} to ${last} (${window.requestCount} requests)`);

const missing = stored.filter((s) => !byNumber.has(s.cpscRecallNumber));
for (const s of missing) {
  const url = `${CPSC_API_BASE}?format=json&RecallNumber=${encodeURIComponent(s.cpscRecallNumber)}`;
  const res = await fetch(url, { headers: { Accept: "application/json" } });
  if (!res.ok) {
    console.error(`CPSC ${url}: HTTP ${res.status}`);
    process.exit(1);
  }
  const body = await res.json();
  const hit = Array.isArray(body) ? body.find((r) => String(r.RecallNumber) === s.cpscRecallNumber) : null;
  if (hit) byNumber.set(s.cpscRecallNumber, hit);
}
const cpscFetchedAt = new Date().toISOString();

const names = (list) => (list ?? []).map((h) => h?.Name ?? "").filter(Boolean);
const notices = stored.map((s) => {
  const c = byNumber.get(s.cpscRecallNumber);
  return {
    recallNumber: s.cpscRecallNumber,
    recallDate: s.recallDate,
    affectedProduct: s.affectedProduct ?? null,
    storedHazards: s.hazards ?? [],
    isResolved: Boolean(s.isResolved),
    officialNoticeUrl: s.officialNoticeUrl ?? null,
    affectedReviews: s.affectedReviews ?? [],
    cpscTitle: c?.Title ?? null,
    cpscUrl: c?.URL ?? null,
    cpscRecallDate: c?.RecallDate ? String(c.RecallDate).slice(0, 10) : null,
    cpscHazards: c ? names(c.Hazards) : [],
    titleHazardMismatch: null,
  };
});

const without = notices.filter((n) => n.cpscTitle === null);
const differ = notices.filter(
  (n) => n.cpscTitle !== null && JSON.stringify(n.storedHazards) !== JSON.stringify(n.cpscHazards)
);
const dateDiffer = notices.filter((n) => n.cpscRecallDate && n.cpscRecallDate !== n.recallDate);

mkdirSync(dirname(out), { recursive: true });
writeFileSync(
  out,
  JSON.stringify(
    {
      edition,
      exportedAt,
      sanityQuery: SANITY_QUERY,
      cpscFetchedAt,
      cpscApi: CPSC_API_BASE,
      cpscNoticesInWindow,
      notices,
    },
    null,
    2
  ) + "\n"
);

console.log(`\nStored hazard text differs from CPSC's current text on ${differ.length} notices:`);
for (const n of differ) console.log(`  ${n.recallNumber} ${n.recallDate} ${n.cpscTitle}`);
if (dateDiffer.length) {
  console.log(`\nStored recall date differs from CPSC's on ${dateDiffer.length} notices:`);
  for (const n of dateDiffer) console.log(`  ${n.recallNumber} stored ${n.recallDate}, CPSC ${n.cpscRecallDate}`);
}
console.log(`\nN=${notices.length} notices, ${first} to ${last}. ${without.length} without a CPSC record.`);
for (const n of without) console.log(`  no CPSC record: ${n.recallNumber} ${n.affectedProduct}`);
console.log(`wrote ${out}`);
