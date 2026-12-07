#!/usr/bin/env node
/**
 * Apply the owner's hand-verified Amazon links (panel idea 5) from the filled
 * worksheet made by scripts/make-hand-verified-worksheet.mjs.
 *
 * WHY
 * The data-integrity rule allows an ASIN only after it is verified to resolve
 * to a live product page. The owner does that by hand, signed in to the
 * Associates account. This script never fetches amazon.com: Amazon's IP
 * License excludes robots, and the person's check is the verification. It
 * stores what they recorded and nothing else.
 *
 * WHAT IT WRITES
 * Per done row, on the review's one partnerId "amazon" link (found by _key):
 *   ASIN row               url = https://www.amazon.com/dp/{ASIN}, verifiedBy,
 *                          verifiedAt; noExactListing is unset
 *   "no exact listing" row url = the row's amazon_search_url, noExactListing
 *                          true, verifiedBy, verifiedAt
 * tag, partnerId, label and _key are never touched. Stored URLs carry no tag=:
 * BuyButton's buildAmazonUrl appends it, so a stored tag would double.
 *
 * Rows are refused (and --write writes nothing) for: an ASIN not matching
 * ASIN_RE, an unclear "no exact listing" mark, both an ASIN and a mark, no
 * verifier, no or bad date (YYYY-MM-DD, a real day, not after today), a
 * duplicate slug, the same ASIN on two reviews, a missing review, a review
 * without exactly one amazon link, a stored link that changed since the
 * worksheet was made, or a bad search URL. The reserved placeholder ASIN
 * B000000000 and a verified_by of SAMPLE are listed in a dry run and refused
 * by --write, and --write refuses a whole file whose first comment line says
 * SAMPLE.
 *
 * Modes (from the repo, env loaded: set -a; . ./.env.local; set +a):
 *   node --import tsx scripts/apply-hand-verified-links.mjs <worksheet.csv>
 *       dry run (default): every row's verdict and before/after url;
 *       exit 1 on any refusal or draft
 *   node --import tsx scripts/apply-hand-verified-links.mjs <worksheet.csv> --write
 *       abort on any refusal, sample, placeholder or draft; back up the docs to
 *       <worksheet dir>/backups/hand-verified-links-<UTC>.json; re-plan against
 *       the fetched docs; commit ONE transaction with ifRevisionId; then verify
 *   node --import tsx scripts/apply-hand-verified-links.mjs <worksheet.csv> --verify
 *       exit 0 only if every done row is stored as recorded
 *   node --import tsx scripts/apply-hand-verified-links.mjs --revert <backup.json>
 *       restore the written link's url, verifiedBy, verifiedAt and
 *       noExactListing from the backup, failing closed if that link changed
 *       since the write; other links on the review are not touched
 *
 * Precedent: .agents/tasks/site-review-fixes-2026-12-07/sanity/copy/fix-copy-integrity-2026-12.mjs
 * Needs SANITY_API_TOKEN.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createClient } from "@sanity/client";
import { parseCsv } from "./lib/csv.mjs";
import {
  ASIN_RE,
  PLACEHOLDER_ASIN,
  amazonProductUrl,
  WORKSHEET_COLUMNS,
} from "../src/lib/affiliate/hand-verified.ts";

const SEARCH_PREFIX = "https://www.amazon.com/s?k=";
const MARK_YES = new Set(["x", "yes", "y", "true", "1"]);
const KEY_RE = /^[A-Za-z0-9_-]+$/;

if (!process.env.SANITY_API_TOKEN) {
  console.error("SANITY_API_TOKEN is not set (set -a; . ./.env.local; set +a). Nothing was written.");
  process.exit(1);
}

const client = createClient({
  projectId: "ofvgjgsi",
  dataset: "production",
  apiVersion: "2024-01-01",
  useCdn: false,
  token: process.env.SANITY_API_TOKEN,
});

/** Today as YYYY-MM-DD in local time: a check cannot be dated in the future. */
function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function isRealDay(s) {
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** Key-order-insensitive deep equality for plain JSON values. */
function sameJson(a, b) {
  const norm = (v) =>
    Array.isArray(v)
      ? v.map(norm)
      : v && typeof v === "object"
        ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, norm(v[k])]))
        : v;
  return JSON.stringify(norm(a)) === JSON.stringify(norm(b));
}

/** True when the file's first comment line ("# …") says SAMPLE: a demonstration file, never applied. */
function isSampleFile(file) {
  const first = readFileSync(file, "utf8")
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .find((l) => l.startsWith("#"));
  return first !== undefined && /sample/i.test(first);
}

/** A verifier named SAMPLE is a demonstration row, never a real check. */
const isSampleVerifier = (name) => name.toLowerCase() === "sample";

function readWorksheet(file) {
  const { header, rows } = parseCsv(readFileSync(file, "utf8"));
  if (header.length !== WORKSHEET_COLUMNS.length || header.some((h, i) => h !== WORKSHEET_COLUMNS[i])) {
    console.error(`ABORT: ${file} header is not the worksheet's columns.`);
    console.error(`  expected: ${WORKSHEET_COLUMNS.join(",")}`);
    console.error(`  found   : ${header.join(",")}`);
    console.error("Nothing was written.");
    process.exit(1);
  }
  return rows.map((r, i) => {
    const t = Object.fromEntries(Object.entries(r).map(([k, v]) => [k, String(v ?? "").trim()]));
    return { ...t, n: t.order || String(i + 1) };
  });
}

/**
 * Checks that need only the worksheet. Returns, per row:
 *   { status: "not done" } | { status: "refused", reason } |
 *   { status: "ok", kind: "asin" | "mark", asin? }
 */
function checkRows(rows) {
  const day = today();
  const out = rows.map((r) => {
    const asin = r.asin;
    const mark = r.no_exact_listing;
    if (!asin && !mark) return { status: "not done" };
    if (mark && !MARK_YES.has(mark.toLowerCase())) return { status: "refused", reason: `unclear mark in no_exact_listing (${JSON.stringify(mark)})` };
    if (asin && mark) return { status: "refused", reason: "both an ASIN and a no-exact-listing mark" };
    if (asin && !ASIN_RE.test(asin)) return { status: "refused", reason: `bad ASIN format (${JSON.stringify(asin)})` };
    if (!r.verified_by) return { status: "refused", reason: "no verifier" };
    if (!r.verified_at) return { status: "refused", reason: "no date" };
    if (!isRealDay(r.verified_at) || r.verified_at > day) return { status: "refused", reason: `bad date (${JSON.stringify(r.verified_at)}; use YYYY-MM-DD, not after ${day})` };
    if (!r.review_slug) return { status: "refused", reason: "no review_slug" };
    return asin ? { status: "ok", kind: "asin", asin } : { status: "ok", kind: "mark" };
  });
  // Duplicates refuse every row involved.
  const slugCount = new Map();
  for (const r of rows) if (r.review_slug) slugCount.set(r.review_slug, (slugCount.get(r.review_slug) ?? 0) + 1);
  const asinSlugs = new Map();
  rows.forEach((r, i) => {
    if (out[i].status === "ok" && out[i].kind === "asin") {
      const s = asinSlugs.get(out[i].asin) ?? new Set();
      s.add(r.review_slug);
      asinSlugs.set(out[i].asin, s);
    }
  });
  rows.forEach((r, i) => {
    if (slugCount.get(r.review_slug) > 1) out[i] = { status: "refused", reason: `review_slug ${r.review_slug} is on more than one row` };
    else if (out[i].status === "ok" && out[i].kind === "asin" && asinSlugs.get(out[i].asin).size > 1)
      out[i] = { status: "refused", reason: `ASIN ${out[i].asin} is on more than one review` };
  });
  return out;
}

/** The review's one amazon link, or an error. */
function amazonLink(doc) {
  const links = (doc?.affiliateLinks ?? []).filter((l) => l?.partnerId === "amazon");
  if (links.length !== 1) return { error: `review has ${links.length} partnerId "amazon" links, expected 1` };
  const link = links[0];
  if (!link._key || !KEY_RE.test(link._key)) return { error: "the amazon link has no usable _key" };
  return { link };
}

/** The link as it should be after the row is applied. */
function plannedLink(link, row, check) {
  const next = { ...link, verifiedBy: row.verified_by, verifiedAt: row.verified_at };
  if (check.kind === "asin") {
    next.url = amazonProductUrl(check.asin);
    delete next.noExactListing;
  } else {
    next.url = row.amazon_search_url;
    next.noExactListing = true;
  }
  return next;
}

/**
 * Evaluate every row against the given published docs.
 * Each entry: { row, verdict: "apply"|"placeholder"|"refused"|"not done", reason?, doc?, key?, before?, link? }
 */
function plan(rows, docs) {
  const bySlug = new Map(docs.map((d) => [d.slug?.current, d]));
  const checks = checkRows(rows);
  return rows.map((row, i) => {
    const c = checks[i];
    if (c.status !== "ok") return { row, verdict: c.status, reason: c.reason };
    const doc = bySlug.get(row.review_slug);
    if (!doc) return { row, verdict: "refused", reason: "review not found in Sanity" };
    const found = amazonLink(doc);
    if (found.error) return { row, verdict: "refused", reason: found.error };
    const { link } = found;
    if (link.url !== row.current_link) return { row, verdict: "refused", reason: `link changed since the worksheet was made (stored ${link.url})` };
    if (c.kind === "mark" && (!row.amazon_search_url.startsWith(SEARCH_PREFIX) || row.amazon_search_url.includes("tag="))) {
      return { row, verdict: "refused", reason: `amazon_search_url must start with ${SEARCH_PREFIX} and carry no tag=` };
    }
    const next = plannedLink(link, row, c);
    const placeholder = c.kind === "asin" && c.asin === PLACEHOLDER_ASIN;
    return {
      row,
      verdict: placeholder || isSampleVerifier(row.verified_by) ? "placeholder" : "apply",
      reason: placeholder ? "SAMPLE PLACEHOLDER" : isSampleVerifier(row.verified_by) ? "SAMPLE VERIFIER" : undefined,
      doc,
      key: link._key,
      before: link,
      link: next,
    };
  });
}

async function fetchReviews(slugs) {
  return client.fetch(
    `*[_type == "toyReview" && slug.current in $slugs && !(_id in path("drafts.**"))]`,
    { slugs }
  );
}

async function draftsFor(ids) {
  if (!ids.length) return [];
  return client.fetch(`*[_id in $ids]._id`, { ids: ids.map((id) => `drafts.${id}`) });
}

function report(entries) {
  for (const e of entries) {
    const head = `row ${String(e.row.n).padStart(3)}  ${e.row.review_slug || "(no slug)"}`;
    if (e.verdict === "not done") {
      console.log(`${head}  not done`);
      continue;
    }
    if (e.verdict === "refused") {
      console.log(`${head}  REFUSED: ${e.reason}`);
      continue;
    }
    const label = e.verdict === "placeholder" ? `${e.reason} (dry run only)` : "to apply";
    const kind = e.link.noExactListing ? " (no exact listing)" : " (product page)";
    console.log(`${head}  ${label}${kind}`);
    console.log(`         before: ${e.before.url}`);
    console.log(`         after : ${e.link.url}${e.link.url === e.before.url ? " (url unchanged)" : ""}`);
    console.log(`         verifiedBy ${JSON.stringify(e.link.verifiedBy)}, verifiedAt ${e.link.verifiedAt}`);
  }
}

function summary(entries) {
  const n = (v) => entries.filter((e) => e.verdict === v).length;
  return { apply: n("apply"), refused: n("refused"), notDone: n("not done"), placeholder: n("placeholder") };
}

function transactionFor(entries, revById) {
  let tx = client.transaction();
  for (const e of entries) {
    const base = `affiliateLinks[_key=="${e.key}"]`;
    const set = {
      [`${base}.url`]: e.link.url,
      [`${base}.verifiedBy`]: e.link.verifiedBy,
      [`${base}.verifiedAt`]: e.link.verifiedAt,
    };
    let p = client.patch(e.doc._id).ifRevisionId(revById.get(e.doc._id));
    if (e.link.noExactListing) {
      set[`${base}.noExactListing`] = true;
      p = p.set(set);
    } else {
      p = p.set(set).unset([`${base}.noExactListing`]);
    }
    tx = tx.patch(p);
  }
  return tx;
}

async function dryRun(file) {
  const rows = readWorksheet(file);
  const slugs = [...new Set(rows.map((r) => r.review_slug).filter(Boolean))];
  const docs = await fetchReviews(slugs);
  const entries = plan(rows, docs);
  console.log(`dry run: ${resolve(file)} (${rows.length} rows, ${docs.length} reviews fetched)\n`);
  report(entries);
  const s = summary(entries);
  const affected = [...new Set(entries.filter((e) => e.doc).map((e) => e.doc._id))];
  const drafts = await draftsFor(affected);
  console.log(`\nsummary: ${s.apply} to apply, ${s.refused} refused, ${s.notDone} not done, ${s.placeholder} sample or placeholder`);
  if (isSampleFile(file)) console.log("this file is marked as a sample in its first comment line: --write is refused");
  console.log(drafts.length ? `drafts found: ${drafts.join(", ")} (publish or discard them before --write)` : "drafts found: none");
  console.log("Nothing was written.");
  return s.refused || drafts.length ? 1 : 0;
}

async function write(file) {
  if (isSampleFile(file)) {
    console.error(`ABORT: ${file} is marked as a sample in its first comment line. Nothing was written.`);
    return 1;
  }
  const rows = readWorksheet(file);
  const slugs = [...new Set(rows.map((r) => r.review_slug).filter(Boolean))];
  const first = plan(rows, await fetchReviews(slugs));
  const s = summary(first);
  if (s.refused || s.placeholder) {
    report(first.filter((e) => e.verdict === "refused" || e.verdict === "placeholder"));
    console.error(`ABORT: ${s.refused} refused, ${s.placeholder} sample or placeholder row(s). Nothing was written.`);
    return 1;
  }
  const todo = first.filter((e) => e.verdict === "apply");
  if (!todo.length) {
    console.log("Nothing to apply. Nothing was written.");
    return 0;
  }
  const ids = [...new Set(todo.map((e) => e.doc._id))];
  const drafts = await draftsFor(ids);
  if (drafts.length) {
    console.error(`ABORT: drafts exist for ${drafts.join(", ")}. Publish or discard them first. Nothing was written.`);
    return 1;
  }
  // Back up the docs as they are now, before anything is written.
  const docs = await client.fetch(`*[_id in $ids]`, { ids });
  const entries = plan(rows, docs).filter((e) => e.verdict !== "not done");
  const bad = entries.filter((e) => e.verdict !== "apply");
  if (bad.length || entries.length !== todo.length) {
    report(bad);
    console.error("ABORT: the documents changed while planning. Nothing was written.");
    return 1;
  }
  const dir = join(dirname(resolve(file)), "backups");
  mkdirSync(dir, { recursive: true });
  const backup = join(dir, `hand-verified-links-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  const planned = Object.fromEntries(entries.map((e) => [e.doc._id, { key: e.key, link: e.link }]));
  writeFileSync(backup, JSON.stringify({ createdAt: new Date().toISOString(), worksheet: resolve(file), docs, planned }, null, 2));
  console.log(`backup: ${backup} (${docs.length} documents)`);
  const revById = new Map(docs.map((d) => [d._id, d._rev]));
  const res = await transactionFor(entries, revById).commit();
  console.log(`committed transaction ${res.transactionId}: ${entries.length} links on ${ids.length} reviews`);
  return verify(file);
}

async function verify(file) {
  const rows = readWorksheet(file);
  const checks = checkRows(rows);
  const slugs = [...new Set(rows.map((r) => r.review_slug).filter(Boolean))];
  const bySlug = new Map((await fetchReviews(slugs)).map((d) => [d.slug?.current, d]));
  const bad = [];
  let applicable = 0;
  rows.forEach((row, i) => {
    const c = checks[i];
    if (c.status === "not done") return;
    if (c.status === "refused") return bad.push(`row ${row.n} ${row.review_slug}: refused (${c.reason}), so it was never applied`);
    if (c.kind === "asin" && c.asin === PLACEHOLDER_ASIN) return bad.push(`row ${row.n} ${row.review_slug}: placeholder ASIN, never applied`);
    if (isSampleVerifier(row.verified_by)) return bad.push(`row ${row.n} ${row.review_slug}: verified_by SAMPLE, never applied`);
    applicable++;
    const found = amazonLink(bySlug.get(row.review_slug));
    if (found.error) return bad.push(`row ${row.n} ${row.review_slug}: ${found.error}`);
    const l = found.link;
    const want = c.kind === "asin" ? amazonProductUrl(c.asin) : row.amazon_search_url;
    if (l.url !== want) bad.push(`row ${row.n} ${row.review_slug}: url is ${l.url}, expected ${want}`);
    if (l.verifiedBy !== row.verified_by) bad.push(`row ${row.n} ${row.review_slug}: verifiedBy is ${JSON.stringify(l.verifiedBy)}`);
    if (l.verifiedAt !== row.verified_at) bad.push(`row ${row.n} ${row.review_slug}: verifiedAt is ${JSON.stringify(l.verifiedAt)}`);
    if (c.kind === "mark" ? l.noExactListing !== true : l.noExactListing !== undefined)
      bad.push(`row ${row.n} ${row.review_slug}: noExactListing is ${JSON.stringify(l.noExactListing)}`);
  });
  for (const b of bad) console.log(`  NOT APPLIED  ${b}`);
  console.log(bad.length ? `VERIFY FAILED: ${bad.length} problem(s) across ${applicable} applicable rows` : `VERIFY PASSED: all ${applicable} applicable rows stored as recorded`);
  return bad.length ? 1 : 0;
}

async function revert(file) {
  if (!file) {
    console.error("--revert needs the backup file path. Nothing was written.");
    return 1;
  }
  const backup = JSON.parse(readFileSync(file, "utf8"));
  const ids = Object.keys(backup.planned ?? {});
  const drafts = await draftsFor(ids);
  if (drafts.length) {
    console.error(`ABORT: drafts exist for ${drafts.join(", ")}. Publish or discard them first. Nothing was reverted.`);
    return 1;
  }
  const current = new Map((await client.fetch(`*[_id in $ids]`, { ids })).map((d) => [d._id, d]));
  const backed = new Map((backup.docs ?? []).map((d) => [d._id, d]));
  const conflicts = [];
  const before = new Map();
  for (const id of ids) {
    const { key, link } = backup.planned[id];
    const cur = current.get(id);
    const old = (backed.get(id)?.affiliateLinks ?? []).find((l) => l._key === key);
    if (typeof key !== "string" || !KEY_RE.test(key)) conflicts.push(`${id} has no usable link _key in the backup`);
    else if (!cur) conflicts.push(`${id} no longer exists`);
    else if (!old) conflicts.push(`${id} link ${key} is not in the backup's docs`);
    else if (!sameJson((cur.affiliateLinks ?? []).find((l) => l._key === key), link))
      conflicts.push(`${id} link ${key} changed since the write`);
    else before.set(id, old);
  }
  if (conflicts.length) {
    conflicts.forEach((c) => console.error(`  CONFLICT ${c}`));
    console.error("ABORT: nothing reverted.");
    return 1;
  }
  // Only the fields the write changed, on the one link it wrote. Any other
  // link on the review, added or edited since, is left as it is.
  let tx = client.transaction();
  for (const id of ids) {
    const old = before.get(id);
    const base = `affiliateLinks[_key=="${backup.planned[id].key}"]`;
    const set = { [`${base}.url`]: old.url };
    const unset = [];
    for (const f of ["verifiedBy", "verifiedAt", "noExactListing"]) {
      if (old[f] === undefined) unset.push(`${base}.${f}`);
      else set[`${base}.${f}`] = old[f];
    }
    let p = client.patch(id).ifRevisionId(current.get(id)._rev).set(set);
    if (unset.length) p = p.unset(unset);
    tx = tx.patch(p);
  }
  const res = await tx.commit();
  console.log(`reverted in transaction ${res.transactionId}: ${ids.length} reviews`);
  return 0;
}

const argv = process.argv.slice(2);
if (argv[0] === "--revert") process.exit(await revert(argv[1]));
const file = argv.find((a) => !a.startsWith("--"));
if (!file) {
  console.error("usage: node --import tsx scripts/apply-hand-verified-links.mjs <worksheet.csv> [--write | --verify]\n       node --import tsx scripts/apply-hand-verified-links.mjs --revert <backup.json>");
  process.exit(2);
}
if (argv.includes("--write")) process.exit(await write(file));
if (argv.includes("--verify")) process.exit(await verify(file));
process.exit(await dryRun(file));
