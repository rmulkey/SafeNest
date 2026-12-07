#!/usr/bin/env node
/**
 * Full-history CPSC recall search into the owner's review queue (expert-panel
 * idea 1), plus the tools to check, undo and present it.
 *
 * WHY
 * The nightly sync only searches recalls published in the last 180 days, so a
 * 2017 recall of a toy still on sale was never compared against the catalog.
 * This runs src/lib/recalls/full-history.ts: every CPSC record from 1973-01-01
 * to today, the same child-product filter and the same matcher. Every hit, and
 * every extra lead named in --extra-leads, becomes a PENDING recallMatchCandidate.
 * Nothing is marked as matching until the owner answers the side-by-side; this
 * never writes hasActiveRecall, recallAlert documents or recall-sync-status.
 *
 * Modes (from the repo, secrets loaded: set -a; . /Users/mulkeyr/SafetyNest/.env.local; set +a):
 *
 *   node --import tsx scripts/recall-full-history-search.mjs [--extra-leads F] [--out DIR]
 *       Read-only dry run of scope "all". Prints counts per tier, the extra-lead
 *       results and failedWindows. --out writes DIR/dry-run-<UTC>/details.json
 *       and a dry-run manifest.json. Exit 1 unless every window and lead resolved.
 *
 *   ... --write --backup-dir DIR [--extra-leads F]
 *       Needs SANITY_API_TOKEN. Refuses between 04:30 and 05:30 UTC, when
 *       recall-sync-status.lastAttemptAt is under 15 minutes old, and when any
 *       draft toyReview or recallMatchCandidate exists. Exports every toyReview
 *       and recallMatchCandidate to DIR/<runId>/backup-before.json, runs, and
 *       rewrites DIR/<runId>/manifest.json after every committed chunk. Writes
 *       details.json. Exit 1 on failed windows.
 *
 *   ... --verify MANIFEST
 *       Read-only. Every manifest review starts at 1973-01-01 and ends no
 *       earlier than the run, every created candidate exists, every patched
 *       candidate has recallDate.
 *
 *   ... --revert MANIFEST [--write]
 *       Dry unless --write. Restores (or unsets) recallSearchFrom on reviews
 *       where it is still 1973-01-01; unsets the fields the run added to
 *       patched candidates whose _rev is still the run's; deletes created
 *       candidates still pending whose _rev is their creating transaction. The
 *       windows go first, so a revert that stops midway leaves pages claiming
 *       less, never a window over a lead that is already gone. Anything that
 *       changed since the run is skipped and reported, and the exit code is 1.
 *       Reviews outside the manifest that also start at 1973-01-01 (searched
 *       by the nightly top-up after the run) are listed and also exit 1: while
 *       any review starts there, the next cron searches every reverted review
 *       again and re-creates the deleted candidates.
 *
 *   ... --side-by-side FILE --manifest MANIFEST --extra-leads F
 *       Read-only against Sanity. Writes the owner's decision document (D8):
 *       Part A the named leads and Part B the strong hits in full, Parts C-D the
 *       weaker hits and Part E any other pending candidate in compact rows,
 *       grouped by review, and an Appendix of re-found candidates already
 *       resolved. One numbered question per pending candidate. CPSC text is
 *       copied from the CPSC record, never retyped. From a dry-run manifest the
 *       document is a DRAFT for checking the format only.
 */
import { createClient } from "@sanity/client";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const { searchFullHistory, cpscDetailFromRaw } = await import(
  "../src/lib/recalls/full-history.ts"
);
const { FULL_HISTORY_START } = await import("../src/lib/recalls/search-window.ts");
const { formatAgeRange } = await import("../src/lib/content/format-age.ts");

const SITE = "https://safenesttoys.com";
const CPSC_BY_NUMBER =
  "https://www.saferproducts.gov/RestWebServices/Recall?format=json&RecallNumber=";
const SYNC_STATUS_ID = "recall-sync-status";
const CHUNK = 50;
/** Candidate fields the run adds with setIfMissing. */
const ADDED_FIELDS = ["recallDate", "cpscDescription", "recallTitle", "officialNoticeUrl"];

const args = process.argv.slice(2);
const has = (name) => args.includes(name);
const value = (name) => {
  const i = args.indexOf(name);
  const v = i >= 0 ? args[i + 1] : undefined;
  return v && !v.startsWith("--") ? v : undefined;
};

const client = createClient({
  projectId: "ofvgjgsi",
  dataset: "production",
  apiVersion: "2024-01-01",
  useCdn: false,
  token: process.env.SANITY_API_TOKEN,
  perspective: "published",
});
// Drafts are visible only in the raw perspective (with a token).
const rawClient = client.withConfig({ perspective: "raw" });

const utcStamp = (d = new Date()) =>
  d.toISOString().replace(/\.\d{3}Z$/, "Z").replace(/:/g, "-");
const readJson = (f) => JSON.parse(readFileSync(f, "utf8"));
const writeJson = (f, v) => {
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, JSON.stringify(v, null, 2) + "\n");
};
const fail = (msg) => {
  console.error(`ABORT: ${msg}`);
  process.exit(1);
};

/** Fetch documents by id in batches, so a long id list stays a small request. */
async function byIds(c, ids, projection) {
  const out = [];
  for (let i = 0; i < ids.length; i += 200) {
    out.push(...(await c.fetch(`*[_id in $ids]${projection}`, { ids: ids.slice(i, i + 200) })));
  }
  return out;
}

/** The three refusals every write in this file shares. */
async function writeGuards(now = new Date()) {
  if (!process.env.SANITY_API_TOKEN) fail("SANITY_API_TOKEN is required for a write.");
  const minutes = now.getUTCHours() * 60 + now.getUTCMinutes();
  if (minutes >= 4 * 60 + 30 && minutes < 5 * 60 + 30) {
    fail(`it is ${now.toISOString()}. Writes are refused between 04:30 and 05:30 UTC (the 05:00 recall cron).`);
  }
  const status = await client.fetch(`*[_id == $id][0]{lastAttemptAt}`, { id: SYNC_STATUS_ID });
  const last = Date.parse(status?.lastAttemptAt ?? "");
  if (Number.isFinite(last) && now.getTime() - last < 15 * 60_000) {
    fail(`recall-sync-status.lastAttemptAt is ${status.lastAttemptAt}, under 15 minutes ago. A sync may still be writing.`);
  }
  const drafts = await rawClient.fetch(
    `*[_id in path("drafts.**") && _type in ["toyReview", "recallMatchCandidate"]]._id`
  );
  if (drafts.length) {
    fail(`${drafts.length} draft toyReview/recallMatchCandidate document(s) exist (${drafts.slice(0, 5).join(", ")}). Publish or discard them first.`);
  }
}

function loadLeads(file) {
  if (!file) return [];
  const leads = readJson(file);
  if (!Array.isArray(leads)) fail(`${file} must hold a JSON array of extra leads.`);
  for (const [i, l] of leads.entries()) {
    for (const k of ["recallNumber", "reviewId", "reason"]) {
      if (typeof l?.[k] !== "string" || !l[k].trim()) fail(`${file} lead ${i + 1} has no ${k}.`);
    }
  }
  return leads;
}

/** A lead's reviewSlug, when given, must be the review's real slug. */
async function checkLeadSlugs(leads) {
  const withSlug = leads.filter((l) => l.reviewSlug);
  if (!withSlug.length) return [];
  const reviews = await byIds(client, [...new Set(withSlug.map((l) => l.reviewId))], `{_id, "slug": slug.current}`);
  const slugOf = new Map(reviews.map((r) => [r._id, r.slug]));
  return withSlug
    .filter((l) => slugOf.has(l.reviewId) && slugOf.get(l.reviewId) !== l.reviewSlug)
    .map((l) => `lead ${l.recallNumber} -> ${l.reviewId}: reviewSlug "${l.reviewSlug}" but the review's slug is "${slugOf.get(l.reviewId)}"`);
}

function manifestFrom(o, meta) {
  const { details, ...rest } = o ?? {};
  void details;
  return { schemaVersion: 1, ...meta, ...rest };
}

function printSummary(o) {
  const count = (pred) => o.details.filter(pred).length;
  const t = o.counts.byTier;
  console.log(`window              : ${o.window.from} to ${o.window.to}`);
  console.log(`CPSC records        : ${o.fetched} fetched, ${o.childRecalls} pass isLikelyChildProduct, earliest dated ${o.earliestRecordDate}`);
  console.log(`failedWindows       : ${JSON.stringify(o.failedWindows)}`);
  console.log(`reviews searched    : ${o.reviewsSearched}`);
  console.log(
    `candidates          : ${o.candidates} on ${new Set(o.details.map((d) => d.reviewId)).size} reviews, ` +
      `from ${new Set(o.details.map((d) => d.recallNumber)).size} notices`
  );
  console.log(`  by tier (D8)      : A ${t.A} named extra leads, B ${t.B} matcher confirmed or brand + term, C ${t.C} shared terms only, D ${t.D} brand only`);
  console.log(
    `  by matcher signal : confirmed ${count((d) => d.matcherConfidence === "confirmed")}, ` +
      `needs-review ${count((d) => d.matcherConfidence === "needs-review")}, ` +
      `not flagged by the matcher (panel lead) ${count((d) => d.matcherConfidence === null)}`
  );
  console.log(`  by existing status: ${JSON.stringify(o.counts.byExistingStatus)}`);
  console.log(
    `${o.dryRun ? "would create / patch" : "created / patched   "}: ${o.createdIds.length} / ${o.patchedIds.length} candidates; ` +
      `review windows ${o.dryRun ? "to set" : "set"}: ${o.reviewIds.length}`
  );
  if (!o.dryRun) console.log(`transactions        : ${o.transactionIds.length}`);
  if (o.extraLeads.length) {
    console.log(`extra leads         : ${o.extraLeads.filter((l) => l.resolved).length} of ${o.extraLeads.length} resolved`);
    for (const l of o.extraLeads) {
      const d = o.details.find((x) => x.candidateId === l.candidateId);
      console.log(
        `  ${l.recallNumber} -> ${l.reviewId}: ` +
          (l.resolved
            ? `resolved, ${l.foundByMatcher ? `also found by the matcher (${d?.matcherConfidence})` : "not found by the matcher, queued as panel-lead"}, existing status ${d?.existingStatus ?? "none"}, ${l.candidateId}`
            : `NOT RESOLVED: ${l.problem}`)
      );
    }
  }
  if (o.skipped) console.log(`skipped             : ${o.skipped}`);
  if (o.error) console.log(`error               : ${o.error}`);
}

async function dryRun() {
  const leadsFile = value("--extra-leads");
  const leads = loadLeads(leadsFile);
  const outDir = value("--out");
  const started = new Date();
  const runId = `dry-run-${utcStamp(started)}`;
  console.log(`Full-history CPSC search ${runId}: DRY RUN, read-only, nothing is written to Sanity.\n`);
  const slugProblems = await checkLeadSlugs(leads);
  const o = await searchFullHistory(client, { scope: "all", dryRun: true, extraLeads: leads, now: started });
  printSummary(o);
  slugProblems.forEach((p) => console.log(`  MISMATCH ${p}`));
  if (outDir) {
    const dir = join(resolve(outDir), runId);
    const detailsFile = join(dir, "details.json");
    writeJson(detailsFile, o.details);
    writeJson(
      join(dir, "manifest.json"),
      manifestFrom(o, {
        runId,
        mode: "dry-run",
        startedAt: started.toISOString(),
        finishedAt: new Date().toISOString(),
        complete: o.ok,
        detailsFile,
        extraLeadsFile: leadsFile ? resolve(leadsFile) : null,
      })
    );
    console.log(`\nwrote ${join(dir, "manifest.json")}\n      ${detailsFile}`);
  }
  const ok = o.ok && !slugProblems.length;
  console.log(ok ? "\nDRY RUN PASSED. Nothing was written." : "\nDRY RUN FAILED. Nothing was written.");
  process.exit(ok ? 0 : 1);
}

async function writeRun() {
  const backupDir = value("--backup-dir");
  if (!backupDir) fail("--write needs --backup-dir DIR.");
  const leadsFile = value("--extra-leads");
  const leads = loadLeads(leadsFile);
  await writeGuards();
  const slugProblems = await checkLeadSlugs(leads);
  if (slugProblems.length) fail(slugProblems.join("; "));

  const started = new Date();
  const runId = `full-history-${utcStamp(started)}`;
  const dir = join(resolve(backupDir), runId);
  const backupFile = join(dir, "backup-before.json");
  const manifestFile = join(dir, "manifest.json");
  const detailsFile = join(dir, "details.json");
  const docs = await rawClient.fetch(`*[_type in ["toyReview", "recallMatchCandidate"]]`);
  writeJson(backupFile, docs);
  console.log(
    `backup: ${backupFile} (${docs.filter((d) => d._type === "toyReview").length} toyReview, ` +
      `${docs.filter((d) => d._type === "recallMatchCandidate").length} recallMatchCandidate)`
  );
  const meta = {
    runId,
    mode: "write",
    startedAt: started.toISOString(),
    backupFile,
    detailsFile,
    extraLeadsFile: leadsFile ? resolve(leadsFile) : null,
  };
  writeJson(manifestFile, { schemaVersion: 1, ...meta, complete: false, transactions: [] });

  const o = await searchFullHistory(client, {
    scope: "all",
    dryRun: false,
    extraLeads: leads,
    now: started,
    onCommit: (progress) => writeJson(manifestFile, manifestFrom(progress, { ...meta, complete: false })),
  });
  writeJson(detailsFile, o.details);
  writeJson(manifestFile, manifestFrom(o, { ...meta, complete: o.ok, finishedAt: new Date().toISOString() }));
  printSummary(o);
  console.log(`\nmanifest: ${manifestFile}\ndetails : ${detailsFile}`);
  if (!o.ok) {
    console.log(
      `\nWRITE FAILED${o.failedWindows.length ? " (failed CPSC windows: nothing was written)" : ""}. ` +
        `${o.transactionIds.length} transaction(s) committed; see the manifest. Revert with --revert ${manifestFile} --write.`
    );
    process.exit(1);
  }
  console.log(`\nWRITE COMPLETE. Next: --verify ${manifestFile}`);
}

async function verifyRun(file) {
  const m = readJson(file);
  if (m.mode !== "write") fail(`${file} is a ${m.mode} manifest; only a write run can be verified.`);
  const bad = [];
  if (!m.complete) bad.push("the manifest is not marked complete");
  const reviews = new Map(
    (await byIds(client, m.reviewIds, `{_id, recallSearchFrom, recallSearchTo}`)).map((r) => [r._id, r])
  );
  for (const id of m.reviewIds) {
    const r = reviews.get(id);
    if (!r) bad.push(`review ${id} not found`);
    else if (r.recallSearchFrom !== FULL_HISTORY_START) bad.push(`review ${id} recallSearchFrom is ${r.recallSearchFrom}`);
    else if (!(typeof r.recallSearchTo === "string" && r.recallSearchTo >= m.window.to)) bad.push(`review ${id} recallSearchTo is ${r.recallSearchTo}, before ${m.window.to}`);
  }
  const created = new Set((await byIds(client, m.createdIds, `{_id}`)).map((c) => c._id));
  for (const id of m.createdIds) if (!created.has(id)) bad.push(`created candidate ${id} not found`);
  const patched = new Map((await byIds(client, m.patchedIds, `{_id, recallDate}`)).map((c) => [c._id, c]));
  for (const id of m.patchedIds) if (!patched.get(id)?.recallDate) bad.push(`patched candidate ${id} has no recallDate`);
  const allReviews = await client.fetch(`count(*[_type == "toyReview"])`);
  console.log(`manifest ${m.runId}: ${m.reviewIds.length} reviews (of ${allReviews} in Sanity), ${m.createdIds.length} created, ${m.patchedIds.length} patched candidates`);
  bad.slice(0, 50).forEach((b) => console.log(`  FAIL ${b}`));
  if (bad.length > 50) console.log(`  ... and ${bad.length - 50} more`);
  console.log(bad.length ? `VERIFY FAILED: ${bad.length} problem(s)` : "VERIFY PASSED");
  process.exit(bad.length ? 1 : 0);
}

async function revertRun(file) {
  const doWrite = has("--write");
  const m = readJson(file);
  if (m.mode !== "write") fail(`${file} is a ${m.mode} manifest; a dry run wrote nothing to revert.`);
  const backupById = new Map(readJson(m.backupFile).map((d) => [d._id, d]));
  const txOf = new Map();
  for (const t of m.transactions ?? []) {
    for (const id of [...t.createdIds, ...t.patchedIds, ...t.reviewIds]) txOf.set(id, t.transactionId);
  }
  const deletes = [];
  const unsets = [];
  const reviewOps = [];
  const skipped = [];
  const notes = [];

  const created = new Map((await byIds(rawClient, m.createdIds, `{_id, _rev, status}`)).map((c) => [c._id, c]));
  for (const id of m.createdIds) {
    const c = created.get(id);
    if (!c) notes.push(`${id}: already gone`);
    else if (c.status !== "pending") skipped.push(`${id}: status is ${c.status}, not pending`);
    else if (c._rev !== txOf.get(id)) skipped.push(`${id}: changed since the run (_rev ${c._rev}, run wrote ${txOf.get(id)})`);
    else deletes.push(id);
  }
  const patched = new Map((await byIds(rawClient, m.patchedIds, `{_id, _rev}`)).map((c) => [c._id, c]));
  for (const id of m.patchedIds) {
    const before = backupById.get(id);
    if (!before) {
      skipped.push(`${id}: not in the backup`);
      continue;
    }
    const added = ADDED_FIELDS.filter((f) => before[f] === undefined);
    if (!added.length) continue;
    const c = patched.get(id);
    if (!c) notes.push(`${id}: no longer exists`);
    else if (c._rev !== txOf.get(id)) skipped.push(`${id}: changed since the run (_rev ${c._rev}, run wrote ${txOf.get(id)})`);
    else unsets.push({ id, rev: c._rev, fields: added });
  }
  const reviews = new Map((await byIds(rawClient, m.reviewIds, `{_id, _rev, recallSearchFrom}`)).map((r) => [r._id, r]));
  for (const id of m.reviewIds) {
    const r = reviews.get(id);
    if (!r) notes.push(`${id}: review no longer exists`);
    else if (r.recallSearchFrom !== FULL_HISTORY_START) notes.push(`${id}: recallSearchFrom is ${r.recallSearchFrom}, left alone`);
    else reviewOps.push({ id, rev: r._rev, from: backupById.get(id)?.recallSearchFrom ?? null });
  }
  // The cron top-up only runs once some published review starts at the
  // full-history start. One outside the manifest keeps that gate open after the
  // revert.
  const manifestReviews = new Set(m.reviewIds);
  const outsideManifest = (
    await client.fetch(
      `*[_type == "toyReview" && recallSearchFrom == $start]{_id, "slug": slug.current}`,
      { start: FULL_HISTORY_START }
    )
  ).filter((r) => !manifestReviews.has(r._id));

  console.log(`revert plan for ${m.runId}${doWrite ? "" : " (DRY RUN)"}, in commit order:`);
  console.log(
    `  restore recallSearchFrom         : ${reviewOps.filter((r) => r.from).length} to the backed-up value, ` +
      `${reviewOps.filter((r) => !r.from).length} unset (recallSearchTo and recallCheckedAt stay: those windows were searched)`
  );
  console.log(`  unset added fields on candidates : ${unsets.length}`);
  console.log(`  delete created candidates        : ${deletes.length}`);
  skipped.forEach((s) => console.log(`  SKIPPED ${s}`));
  notes.forEach((s) => console.log(`  note ${s}`));
  if (outsideManifest.length) {
    console.log(
      `  WARNING ${outsideManifest.length} review(s) outside this manifest also start at ${FULL_HISTORY_START}. ` +
        `While any review does, the 05:00 cron's top-up treats every reverted review as uncovered, searches it ` +
        `again and re-creates the deleted candidates. Unset recallSearchFrom on these too, or the revert will not stick:`
    );
    outsideManifest.forEach((r) => console.log(`    ${r._id} (/reviews/${r.slug})`));
  }
  const incomplete = skipped.length + outsideManifest.length;
  if (!doWrite) {
    console.log(
      `\nDRY RUN: nothing written.${skipped.length ? ` ${skipped.length} item(s) would be skipped.` : ""}` +
        `${outsideManifest.length ? ` ${outsideManifest.length} review(s) outside the manifest need reverting too.` : ""}`
    );
    process.exit(incomplete ? 1 : 0);
  }

  await writeGuards();
  // Windows narrow before any lead disappears: a pending candidate is what keeps
  // a full-history sentence short of the lead's date.
  const ops = [
    ...reviewOps.map((r) => (tx) =>
      tx.patch(
        r.from
          ? client.patch(r.id).ifRevisionId(r.rev).set({ recallSearchFrom: r.from })
          : client.patch(r.id).ifRevisionId(r.rev).unset(["recallSearchFrom"])
      )
    ),
    ...unsets.map((u) => (tx) => tx.patch(client.patch(u.id).ifRevisionId(u.rev).unset(u.fields))),
    ...deletes.map((id) => (tx) => tx.delete(id)),
  ];
  const transactionIds = [];
  for (let i = 0; i < ops.length; i += CHUNK) {
    const tx = client.transaction();
    ops.slice(i, i + CHUNK).forEach((op) => op(tx));
    const res = await tx.commit();
    transactionIds.push(res.transactionId);
    console.log(`  committed ${Math.min(i + CHUNK, ops.length)}/${ops.length} (${res.transactionId})`);
  }
  const log = join(dirname(resolve(file)), `revert-${utcStamp()}.json`);
  writeJson(log, { runId: m.runId, transactionIds, reviewOps, unsets, deletes, skipped, notes, outsideManifest });
  console.log(`\nREVERTED ${ops.length} operation(s); log ${log}`);
  if (outsideManifest.length) {
    console.log(`${outsideManifest.length} review(s) outside the manifest still start at ${FULL_HISTORY_START}; see the WARNING above.`);
  }
  process.exit(incomplete ? 1 : 0);
}

// ---------------------------------------------------------------------------
// Side-by-side (D8)
// ---------------------------------------------------------------------------

/**
 * The token rule of scripts/resolve-recall-leads-against-cpsc.mjs, copied
 * because that script runs on import: words of 4+ characters outside this STOP
 * list.
 */
const STOP = new Set([
  "the", "and", "for", "with", "set", "sets", "toy", "toys", "baby", "babies",
  "kids", "kid", "infant", "toddler", "child", "children", "piece", "pieces",
  "pack", "play", "playset", "game", "games", "first", "my", "of", "in", "a",
  "an", "to", "classic", "deluxe", "jumbo", "mini", "large", "small", "other",
  "lights", "sounds", "sound", "activity", "board", "boards",
]);
const tokens = (s) =>
  new Set(
    (s || "")
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, " ")
      .split(/[\s-]+/)
      .filter((t) => t.length >= 4 && !STOP.has(t))
  );

/** Whitespace collapsed; the only change made to CPSC text outside a table. */
const ws = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
/** A Markdown table cell: whitespace collapsed and pipes escaped, nothing else. */
const cell = (s) => ws(s).replace(/\|/g, "\\|") || "—";
const joinCell = (list, sep = "; ") => cell(list.map(ws).filter(Boolean).join(sep));

const IDENTIFIER = /\d|\b(model|style|upc|date[- ]?code)s?\b/i;
/**
 * Verbatim sentences of CPSC's description that carry an identifier (a digit,
 * or the words model, style, UPC or date code), up to 300 characters.
 */
function identifierExcerpt(description) {
  if (!description) return "";
  const sentences = description.split(/(?<=[.!?])\s+/);
  const picked = sentences.filter((s) => IDENTIFIER.test(s));
  if (!picked.length) return "";
  const text = picked.join(" … ");
  if (picked.length === sentences.length && text.length <= 300) return text;
  return text.length + 2 <= 300 ? `${text} …` : `${text.slice(0, 299)}…`;
}

function suggestion(cpsc, productName) {
  const names = (cpsc?.Products ?? []).map((p) => p.Name).filter(Boolean);
  if (!names.length) return "look closer (CPSC lists no product name)";
  const review = tokens(productName);
  const overlap = [...new Set(names.flatMap((n) => [...tokens(n)].filter((t) => review.has(t))))];
  return overlap.length ? `look closer (shares "${overlap.join('", "')}")` : "different product";
}

function sharedWords(cpsc, productName) {
  const review = tokens(productName);
  const words = [...new Set((cpsc?.Products ?? []).flatMap((p) => [...tokens(p.Name)]))];
  return {
    shared: words.filter((t) => review.has(t)),
    missing: words.filter((t) => !review.has(t)),
  };
}

const ageLabel = (r) =>
  r?.ageRange && (Number.isFinite(r.ageRange.minMonths) || Number.isFinite(r.ageRange.maxMonths))
    ? formatAgeRange(r.ageRange.minMonths, r.ageRange.maxMonths)
    : "not recorded";
const materialsOf = (r) => (r?.materials?.length ? r.materials.join(", ") : "none stored");
const firms = (c) =>
  [
    c.Manufacturers?.length ? `Manufacturers: ${c.Manufacturers.join(", ")}` : "",
    c.Importers?.length ? `Importers: ${c.Importers.join(", ")}` : "",
    c.Distributors?.length ? `Distributors: ${c.Distributors.join(", ")}` : "",
  ].filter(Boolean);

function questionText(e) {
  return `Is CPSC recall ${e.recallNumber} ("${ws(e.recallTitle)}") about the product reviewed at /reviews/${e.review.slug} (${ws(e.review.productName)})? Answer: same product / different product / not sure.`;
}

function christmasFlag(e, xmas) {
  const posts = xmas.get(e.reviewId) ?? [];
  return posts.length ? `Christmas list: yes (${posts.join(", ")})` : "Christmas list: no";
}

function fullSection(e, xmas) {
  const c = e.cpsc;
  const { shared, missing } = sharedWords(c, e.review.productName);
  const models = (c.Products ?? []).map((p) => ws(p.Model)).filter(Boolean);
  const excerpt = identifierExcerpt(c.Description);
  const lines = [
    `### Q${e.q} · CPSC recall ${e.recallNumber} and /reviews/${e.review.slug}`,
    "",
    `Candidate \`${e.candidateId}\` · tier ${e.tier} · status ${e.statusLabel} · queued by ${e.source} · ${christmasFlag(e, xmas)}`,
    "",
    "| | CPSC notice | Reviewed product |",
    "|---|---|---|",
    `| Number and date | ${cell(`${e.recallNumber}, published ${e.recallDate}`)} | ${cell(`/reviews/${e.review.slug}`)} |`,
    `| Title / name | ${cell(e.recallTitle)} | ${cell(e.review.productName)} |`,
    `| Firms / brand | ${joinCell(firms(c))} | ${cell(e.review.brand)} |`,
    `| Product names | ${joinCell((c.Products ?? []).map((p) => p.Name))} | ${cell(e.review.productName)} |`,
    `| Units | ${joinCell((c.Products ?? []).map((p) => p.NumberOfUnits))} | — |`,
    `| Where sold | ${joinCell(c.Retailers ?? [], ", ")} | — |`,
    `| Age label | — | ${cell(ageLabel(e.review))} |`,
    `| Materials | — | ${cell(materialsOf(e.review))} |`,
    `| Link | ${cell(e.officialNoticeUrl)} | ${cell(`${SITE}/reviews/${e.review.slug}`)} |`,
    "",
    "**CPSC's description (verbatim)**",
    "",
    c.Description ? `> ${c.Description}` : "CPSC's record has no Description field.",
    "",
    "**Why it may be the same product**",
    "",
    ...(e.matcherConfidence
      ? e.matchEvidence.map((m) => `- Matcher (${e.matcherConfidence}): ${m}`)
      : ["- The matcher did not flag this pair."]),
    ...(e.extraLead ? [`- Named lead: ${e.extraLead.reason}`] : []),
    `- Words shared by CPSC's product names and the review's product name: ${shared.length ? shared.map((s) => `"${s}"`).join(", ") : "none"}.`,
    "",
    "**Why it may not be**",
    "",
    `- CPSC model numbers (Products[].Model): ${models.length ? models.join(", ") : "blank"}.`,
    `- CPSC UPCs (ProductUPCs): ${c.ProductUPCs?.length ? c.ProductUPCs.join(", ") : "none listed"}.`,
    `- Identifier sentences in CPSC's description (verbatim): ${excerpt ? `"${excerpt}"` : "none"}.`,
    "- The review stores no model number, style number or UPC.",
    `- Words in CPSC's product names missing from the review's product name: ${missing.length ? missing.map((s) => `"${s}"`).join(", ") : "none"}.`,
    "",
  ];
  if (e.extraLead?.panelNote) lines.push(`**Panel note:** ${e.extraLead.panelNote}`, "");
  lines.push(`**Q${e.q}** (candidate \`${e.candidateId}\`): ${questionText(e)}`, "");
  return lines.join("\n");
}

function compactGroups(entries, xmas) {
  const byReview = new Map();
  for (const e of entries) {
    if (!byReview.has(e.reviewId)) byReview.set(e.reviewId, []);
    byReview.get(e.reviewId).push(e);
  }
  const out = [];
  for (const group of byReview.values()) {
    const r = group[0].review;
    out.push(
      `#### ${ws(r.productName)} · /reviews/${r.slug}`,
      "",
      `Brand: ${ws(r.brand) || "not recorded"} · Age label: ${ageLabel(r)} · Materials: ${materialsOf(r)} · ${christmasFlag(group[0], xmas)} · ${group.length} candidate(s)`,
      "",
      "| Q | Candidate | Recall | Date | Title | CPSC product names | Identifier excerpt (verbatim from CPSC's description) | Notice | Why flagged | Machine suggestion (not a decision) | Question |",
      "|---|---|---|---|---|---|---|---|---|---|---|"
    );
    for (const e of group) {
      const why = e.matchEvidence.filter((m) => !m.startsWith("Signal is suggestive"));
      out.push(
        `| Q${e.q} | \`${e.candidateId}\` | ${cell(e.recallNumber)} | ${cell(e.recallDate)} | ${cell(e.recallTitle)} | ` +
          `${joinCell((e.cpsc?.Products ?? []).map((p) => p.Name))} | ${cell(identifierExcerpt(e.cpsc?.Description))} | ` +
          `${cell(e.officialNoticeUrl)} | ${joinCell(why, " ")} | ${cell(suggestion(e.cpsc, r.productName))} | ${cell(questionText(e))} |`
      );
    }
    out.push("");
  }
  return out.join("\n");
}

async function fetchCpscByNumber(n) {
  const res = await fetch(CPSC_BY_NUMBER + encodeURIComponent(n), { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`CPSC ${n}: HTTP ${res.status}`);
  const body = await res.json();
  return Array.isArray(body) ? body : [];
}

async function sideBySide(outFile) {
  const manifestFile = value("--manifest");
  const leadsFile = value("--extra-leads");
  if (!manifestFile || !leadsFile) fail("--side-by-side needs --manifest MANIFEST and --extra-leads FILE.");
  const m = readJson(manifestFile);
  const details = readJson(m.detailsFile);
  const leads = loadLeads(leadsFile);
  const draft = m.mode !== "write";

  const [candidates, reviews, xmasPosts] = await Promise.all([
    client.fetch(
      `*[_type == "recallMatchCandidate"]{_id, status, recallNumber, recallTitle, recallDate, officialNoticeUrl, matchEvidence, source, "reviewId": review._ref}`
    ),
    client.fetch(`*[_type == "toyReview"]{_id, "slug": slug.current, productName, brand, ageRange, materials}`),
    client.fetch(
      `*[_type == "blogPost" && string::startsWith(slug.current, "christmas-gifts-for-")]{"slug": slug.current, "picks": body[_type == "reviewPick"].review._ref}`
    ),
  ]);
  const live = new Map(candidates.map((c) => [c._id, c]));
  const reviewById = new Map(reviews.map((r) => [r._id, r]));
  const xmas = new Map();
  for (const p of xmasPosts) {
    for (const id of new Set(p.picks ?? [])) xmas.set(id, [...(xmas.get(id) ?? []), p.slug]);
  }

  const problems = [];
  const entries = [];
  for (const d of details) {
    const c = live.get(d.candidateId);
    if (!c && !draft) problems.push(`${d.candidateId} is in details.json but not in Sanity`);
    const status = c?.status ?? "pending";
    entries.push({
      ...d,
      status,
      statusLabel: c ? status : "pending (not yet in Sanity: dry-run manifest)",
    });
  }
  // Part E: pending candidates this search did not find.
  const inDetails = new Set(details.map((d) => d.candidateId));
  const cpscByNumber = new Map(details.map((d) => [d.recallNumber, d.cpsc]));
  for (const c of candidates.filter((x) => x.status === "pending" && !inDetails.has(x._id))) {
    let cpsc = cpscByNumber.get(c.recallNumber);
    if (!cpsc) {
      try {
        const raw = (await fetchCpscByNumber(c.recallNumber))[0];
        cpsc = raw ? cpscDetailFromRaw(raw) : null;
      } catch (err) {
        console.log(`  CPSC ${c.recallNumber}: fetch failed (${String(err).slice(0, 80)})`);
      }
      if (cpsc) cpscByNumber.set(c.recallNumber, cpsc);
      await new Promise((r) => setTimeout(r, 300));
    }
    const r = reviewById.get(c.reviewId);
    if (!r) problems.push(`pending ${c._id} points at missing review ${c.reviewId}`);
    entries.push({
      candidateId: c._id,
      recallNumber: c.recallNumber,
      reviewId: c.reviewId,
      recallTitle: c.recallTitle ?? cpsc?.Title ?? "",
      recallDate: c.recallDate ?? cpsc?.RecallDate?.slice(0, 10) ?? "unknown",
      officialNoticeUrl: c.officialNoticeUrl ?? cpsc?.URL ?? "",
      tier: "E",
      source: c.source ?? "unknown",
      matcherConfidence: null,
      matchEvidence: c.matchEvidence ?? [],
      matchScore: null,
      existingStatus: "pending",
      extraLead: null,
      review: {
        _id: c.reviewId,
        slug: r?.slug ?? null,
        productName: r?.productName ?? "",
        brand: r?.brand ?? null,
        ageRange: r?.ageRange ?? null,
        materials: r?.materials ?? [],
      },
      cpsc: cpsc ?? { Products: [], ProductUPCs: [], Description: null },
      status: "pending",
      statusLabel: "pending",
    });
  }

  const pending = entries.filter((e) => e.status === "pending");
  const resolved = entries.filter((e) => e.status !== "pending");
  const leadIndex = (e) =>
    leads.findIndex((l) => l.recallNumber === e.recallNumber && l.reviewId === e.reviewId);
  const byReviewThenDate = (a, b) =>
    String(a.review.slug).localeCompare(String(b.review.slug)) ||
    String(b.recallDate).localeCompare(String(a.recallDate)) ||
    a.candidateId.localeCompare(b.candidateId);
  const parts = {
    A: pending.filter((e) => e.tier === "A").sort((a, b) => leadIndex(a) - leadIndex(b)),
    B: pending.filter((e) => e.tier === "B").sort(byReviewThenDate),
    C: pending.filter((e) => e.tier === "C").sort(byReviewThenDate),
    D: pending.filter((e) => e.tier === "D").sort(byReviewThenDate),
    E: pending.filter((e) => e.tier === "E").sort(byReviewThenDate),
  };
  let q = 0;
  for (const k of ["A", "B", "C", "D", "E"]) for (const e of parts[k]) e.q = ++q;

  for (const l of leads) {
    if (!entries.some((e) => e.recallNumber === l.recallNumber && e.reviewId === l.reviewId && e.tier === "A")) {
      problems.push(`extra lead ${l.recallNumber} -> ${l.reviewId} is not in details.json as tier A`);
    }
  }
  const qIds = pending.map((e) => e.candidateId);
  const livePending = candidates.filter((c) => c.status === "pending").map((c) => c._id);
  for (const id of livePending) {
    const n = qIds.filter((x) => x === id).length;
    if (n !== 1) problems.push(`pending candidate ${id} has ${n} questions`);
  }

  const total = q;
  const doc = [
    `# ${draft ? "DRAFT · " : ""}Owner decision: is each CPSC recall about the reviewed product?`,
    "",
    `Search run \`${m.runId}\` (${m.mode}): CPSC records published from ${m.window.from} to ${m.window.to}. ` +
      `Generated ${new Date().toISOString()} from \`${resolve(manifestFile)}\`.`,
    "",
    ...(draft
      ? [
          `> DRAFT rendered from a dry-run manifest. The candidates marked "not yet in Sanity" do not exist yet. ` +
            "This file is for checking the format. Do not answer it.",
          "",
        ]
      : []),
    "## Counts",
    "",
    "| Part | What it holds | Questions |",
    "|---|---|---|",
    `| A | The ${leads.length} notice-review pairs named in the expert panel report, in full detail | ${parts.A.length} |`,
    `| B | Matcher "confirmed" signal, or the brand plus a shared term, in full detail | ${parts.B.length} |`,
    `| C | Shared terms only, compact rows grouped by review | ${parts.C.length} |`,
    `| D | Brand only, compact rows grouped by review | ${parts.D.length} |`,
    `| E | Other pending candidates this search did not find, compact rows | ${parts.E.length} |`,
    `| Appendix | Re-found candidates already resolved (no question) | ${resolved.length} |`,
    "",
    `Total questions: ${total}, numbered Q1 to Q${total}.`,
    "",
    "## What each answer does",
    "",
    '- **same product**: the candidate becomes `confirmed`. The review page shows a "Past CPSC recall on file" notice above every buy button, quoting CPSC\'s description and linking the official notice. Its recall sentence becomes "A matching CPSC recall was located as of <date>. See the official notice for instructions."',
    '- **different product**: the candidate becomes `rejected`. It stops narrowing the review\'s "No matching CPSC recall was located in CPSC records published from <from> to <to>." window.',
    "- **not sure**, or no answer: nothing changes. The candidate stays pending, and the review's window keeps stopping short of this recall's date.",
    "",
    "## How to answer",
    "",
    '- Per question: "Q3 same product", "Q4 different product".',
    '- Per part: "Part D: different product", listing any exceptions by Q number.',
    '- "Accept suggestions" for Part C, D or E: each row takes its machine suggestion. "look closer" rows are recorded as not sure.',
    "- Anything you do not answer is recorded as not sure.",
    "",
    "The machine suggestion compares the words of CPSC's product names with the review's product name. It is not a decision. CPSC text below is copied from the CPSC record; table cells only have whitespace collapsed and pipes escaped.",
    "",
    "## Part A: named leads",
    "",
    ...parts.A.map((e) => fullSection(e, xmas)),
    "## Part B: matcher confirmed, or brand plus a shared term",
    "",
    ...parts.B.map((e) => fullSection(e, xmas)),
    "## Part C: shared terms only",
    "",
    compactGroups(parts.C, xmas),
    "## Part D: brand only",
    "",
    compactGroups(parts.D, xmas),
    "## Part E: other pending candidates",
    "",
    parts.E.length ? compactGroups(parts.E, xmas) : "None.\n",
    "## Appendix: re-found candidates already resolved (no question)",
    "",
    ...(resolved.length
      ? [
          "| Candidate | Recall | Date | Title | Review | Status |",
          "|---|---|---|---|---|---|",
          ...resolved
            .sort(byReviewThenDate)
            .map(
              (e) =>
                `| \`${e.candidateId}\` | ${cell(e.recallNumber)} | ${cell(e.recallDate)} | ${cell(e.recallTitle)} | ${cell(`/reviews/${e.review.slug}`)} | ${cell(e.status)} |`
            ),
        ]
      : ["None."]),
    "",
  ].join("\n");

  mkdirSync(dirname(resolve(outFile)), { recursive: true });
  writeFileSync(outFile, doc);
  console.log(`wrote ${resolve(outFile)}${draft ? " (DRAFT, from a dry-run manifest)" : ""}`);
  console.log(
    `questions: ${total} (A ${parts.A.length}, B ${parts.B.length}, C ${parts.C.length}, D ${parts.D.length}, E ${parts.E.length}); ` +
      `appendix ${resolved.length}; Sanity pending candidates ${livePending.length}, each with exactly one question: ${problems.some((p) => p.startsWith("pending")) ? "NO" : "yes"}`
  );
  problems.forEach((p) => console.log(`  PROBLEM ${p}`));
  process.exit(problems.length ? 1 : 0);
}

if (has("--side-by-side")) await sideBySide(value("--side-by-side") ?? fail("--side-by-side needs FILE."));
else if (has("--verify")) await verifyRun(value("--verify") ?? fail("--verify needs MANIFEST."));
else if (has("--revert")) await revertRun(value("--revert") ?? fail("--revert needs MANIFEST."));
else if (has("--write")) await writeRun();
else await dryRun();
