#!/usr/bin/env node
/**
 * Apply the owner's answers from the recall side-by-side to the
 * recallMatchCandidate queue (expert-panel idea 1).
 *
 * WHY
 * The full-history search (scripts/recall-full-history-search.mjs) queues every
 * possible match as pending, and nothing is marked as matching until the owner
 * says so. This records those answers exactly as given and nothing else:
 *
 *   same_product       -> status "confirmed": the review shows "Past CPSC recall
 *                         on file" with CPSC's description and notice link
 *   different_product  -> status "rejected": the lead stops narrowing the
 *                         review's no-match window
 *   not_sure           -> no write; the candidate stays pending
 *
 * It writes candidate documents only. It never writes toyReview documents,
 * hasActiveRecall, recallAlert documents or recall-sync-status.
 *
 * Decisions file (A0 shape, schemaVersion 1):
 *   { schemaVersion, searchRunId, sideBySide, decidedBy, decidedAt,
 *     decisions: [{ question, candidateId, recallNumber, reviewId, reviewSlug,
 *                   decision, ownerAnswer }] }
 *
 * Modes (from the repo, secrets loaded: set -a; . /Users/mulkeyr/SafetyNest/.env.local; set +a):
 *   node --import tsx scripts/apply-recall-owner-decisions.mjs --decisions F --manifest M --side-by-side MD
 *       Dry run. Fails closed unless: schemaVersion is 1 and searchRunId is the
 *       manifest's runId; every question in MD has exactly one row and no row
 *       names a question MD lacks; each row's candidate exists with the same
 *       recallNumber and review; its status is pending or already the target;
 *       decidedBy and decidedAt are set. Every same_product row is checked
 *       against the live CPSC record (it must exist and its title must equal the
 *       candidate's). Prints the planned writes. A dry-run search manifest
 *       validates against its details.json, as a rehearsal; it cannot be written.
 *   ... --write --backup-dir DIR
 *       Same checks, then refuses between 04:30 and 05:30 UTC, when
 *       recall-sync-status.lastAttemptAt is under 15 minutes old, or when any
 *       draft toyReview or recallMatchCandidate exists. Backs up the touched
 *       candidates to DIR/<applyRunId>/backup-before.json and patches each with
 *       ifRevisionId. DIR/<applyRunId>/manifest.json records the transaction ids.
 *   ... --verify --decisions F
 *       Read-only: every row's candidate has the status its answer maps to.
 *   ... --revert BACKUP [--write]
 *       Dry unless --write. Restores (createOrReplace) each backed-up candidate
 *       whose current _rev is still the apply transaction's. Any other is
 *       reported and left alone, and the exit code is 1.
 */
import { createClient } from "@sanity/client";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const { normalizeRecall } = await import("../src/lib/recalls/normalize.ts");

const CPSC_BY_NUMBER =
  "https://www.saferproducts.gov/RestWebServices/Recall?format=json&RecallNumber=";
const SYNC_STATUS_ID = "recall-sync-status";
const CHUNK = 50;
const TARGET = { same_product: "confirmed", different_product: "rejected", not_sure: null };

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

async function byIds(c, ids, projection) {
  const out = [];
  for (let i = 0; i < ids.length; i += 200) {
    out.push(...(await c.fetch(`*[_id in $ids]${projection}`, { ids: ids.slice(i, i + 200) })));
  }
  return out;
}

/** The same refusals as scripts/recall-full-history-search.mjs --write. */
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

/** Question number -> candidate id, as printed by the side-by-side generator. */
function parseQuestions(md) {
  const found = [];
  for (const re of [
    /^\*\*Q(\d+)\*\* \(candidate `([^`]+)`\): Is CPSC recall /gm,
    /^\| Q(\d+) \| `([^`]+)` \|/gm,
  ]) {
    for (const m of md.matchAll(re)) found.push({ q: Number(m[1]), candidateId: m[2] });
  }
  const problems = [];
  const asked = (md.match(/\? Answer: same product \/ different product \/ not sure\./g) ?? []).length;
  if (asked !== found.length) problems.push(`the side-by-side asks ${asked} questions but ${found.length} carry a Q number and candidate id`);
  const byQ = new Map();
  for (const f of found) {
    if (byQ.has(f.q)) problems.push(`Q${f.q} appears more than once in the side-by-side`);
    byQ.set(f.q, f.candidateId);
  }
  return { byQ, problems };
}

async function fetchCpsc(n) {
  const res = await fetch(CPSC_BY_NUMBER + encodeURIComponent(n), { headers: { Accept: "application/json" } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await res.json();
  return Array.isArray(body) ? body : [];
}

/**
 * Validate the decisions file and plan the writes. Returns the problems found;
 * any problem means nothing may be written.
 */
async function validate(decisionsFile, manifestFile, mdFile) {
  const d = readJson(decisionsFile);
  const m = readJson(manifestFile);
  const md = readFileSync(mdFile, "utf8");
  const draft = m.mode !== "write";
  const problems = [];

  if (d.schemaVersion !== 1) problems.push(`schemaVersion is ${JSON.stringify(d.schemaVersion)}, expected 1`);
  if (d.searchRunId !== m.runId) problems.push(`searchRunId ${JSON.stringify(d.searchRunId)} is not the manifest's runId ${m.runId}`);
  if (typeof d.decidedBy !== "string" || !d.decidedBy.trim()) problems.push("decidedBy is empty");
  if (typeof d.decidedAt !== "string" || !d.decidedAt.trim() || Number.isNaN(Date.parse(d.decidedAt))) {
    problems.push(`decidedAt ${JSON.stringify(d.decidedAt)} is empty or not a date`);
  }
  if (typeof d.sideBySide !== "string" || resolve(d.sideBySide) !== resolve(mdFile)) {
    problems.push(`sideBySide ${JSON.stringify(d.sideBySide)} is not the --side-by-side file ${resolve(mdFile)}`);
  }
  const rows = Array.isArray(d.decisions) ? d.decisions : [];
  if (!Array.isArray(d.decisions)) problems.push("decisions is not an array");

  const { byQ, problems: mdProblems } = parseQuestions(md);
  problems.push(...mdProblems);
  const rowsByQ = new Map();
  for (const r of rows) {
    if (!Number.isInteger(r?.question)) {
      problems.push(`a row has no integer question: ${JSON.stringify(r).slice(0, 120)}`);
      continue;
    }
    rowsByQ.set(r.question, [...(rowsByQ.get(r.question) ?? []), r]);
  }
  for (const qn of byQ.keys()) {
    const n = rowsByQ.get(qn)?.length ?? 0;
    if (n !== 1) problems.push(`Q${qn} has ${n} rows, expected exactly 1`);
  }
  for (const qn of rowsByQ.keys()) if (!byQ.has(qn)) problems.push(`row for Q${qn}, which the side-by-side does not ask`);

  const ids = [...new Set(rows.map((r) => r?.candidateId).filter((x) => typeof x === "string"))];
  const live = new Map(
    (await byIds(client, ids, `{_id, _rev, status, recallNumber, recallTitle, "reviewId": review._ref, "reviewSlug": review->slug.current}`)).map((c) => [c._id, c])
  );
  const planned = new Map();
  if (draft) {
    for (const x of readJson(m.detailsFile)) {
      planned.set(x.candidateId, {
        _id: x.candidateId,
        status: x.existingStatus ?? "pending",
        recallNumber: x.recallNumber,
        recallTitle: x.recallTitle,
        reviewId: x.reviewId,
        reviewSlug: x.review?.slug,
      });
    }
  }

  const plan = [];
  const cpscChecks = [];
  for (const r of rows) {
    if (!Number.isInteger(r?.question)) continue;
    const tag = `Q${r.question} (${r.candidateId})`;
    if (!(r.decision in TARGET)) {
      problems.push(`${tag}: decision ${JSON.stringify(r.decision)} is not same_product, different_product or not_sure`);
      continue;
    }
    if (byQ.has(r.question) && byQ.get(r.question) !== r.candidateId) {
      problems.push(`${tag}: the side-by-side asks Q${r.question} about ${byQ.get(r.question)}`);
    }
    const c = live.get(r.candidateId) ?? planned.get(r.candidateId);
    if (!c) {
      problems.push(`${tag}: candidate not found${draft ? " in Sanity or the dry run's details.json" : " in Sanity"}`);
      continue;
    }
    if (c.recallNumber !== r.recallNumber) problems.push(`${tag}: recallNumber ${r.recallNumber}, candidate has ${c.recallNumber}`);
    if (c.reviewId !== r.reviewId) problems.push(`${tag}: reviewId ${r.reviewId}, candidate points at ${c.reviewId}`);
    if (r.reviewSlug !== undefined && c.reviewSlug !== r.reviewSlug) problems.push(`${tag}: reviewSlug ${r.reviewSlug}, review's slug is ${c.reviewSlug}`);
    const target = TARGET[r.decision];
    if (c.status !== "pending" && c.status !== target) {
      problems.push(`${tag}: status is ${c.status}; only a pending candidate (or one already ${target ?? "unchanged"}) can take this answer`);
      continue;
    }
    if (target && (typeof r.ownerAnswer !== "string" || !r.ownerAnswer.trim())) {
      problems.push(`${tag}: ownerAnswer is empty`);
    }
    if (!target) continue;
    if (c.status === target) {
      plan.push({ row: r, candidate: c, target, already: true });
      continue;
    }
    const p = { row: r, candidate: c, target, already: false, inSanity: live.has(r.candidateId) };
    plan.push(p);
    if (r.decision === "same_product") cpscChecks.push(p);
  }

  for (const p of cpscChecks) {
    const n = p.row.recallNumber;
    try {
      const records = await fetchCpsc(n);
      const rec = records.map(normalizeRecall).find((x) => x?.recallNumber === n) ?? null;
      if (!rec) problems.push(`Q${p.row.question}: CPSC returned no usable record for recall ${n}`);
      else if (rec.title !== p.candidate.recallTitle) {
        problems.push(`Q${p.row.question}: CPSC's title for ${n} is "${rec.title}", the candidate has "${p.candidate.recallTitle}"`);
      } else p.cpsc = rec;
    } catch (err) {
      problems.push(`Q${p.row.question}: CPSC fetch for ${n} failed (${String(err).slice(0, 80)})`);
    }
    await new Promise((r) => setTimeout(r, 300));
  }

  return { d, m, draft, rows, plan, problems, liveCount: ids.filter((id) => live.has(id)).length };
}

function printPlan(v) {
  const writes = v.plan.filter((p) => !p.already);
  const count = (dec) => v.rows.filter((r) => r?.decision === dec).length;
  console.log(
    `decisions: ${v.rows.length} rows · same_product ${count("same_product")}, different_product ${count("different_product")}, not_sure ${count("not_sure")}`
  );
  if (v.draft) {
    console.log(
      `DRAFT: manifest ${v.m.runId} is a dry run. ${v.rows.length - v.liveCount} row(s) name candidates that are not in Sanity yet, so they were checked against its details.json. This cannot be written.`
    );
  }
  console.log(`planned writes: ${writes.length} (confirmed ${writes.filter((p) => p.target === "confirmed").length}, rejected ${writes.filter((p) => p.target === "rejected").length}); already applied: ${v.plan.length - writes.length}`);
  for (const p of writes) console.log(`  Q${p.row.question} ${p.row.candidateId}: ${p.candidate.status} -> ${p.target}`);
}

function patchFor(v, p, rev) {
  const r = p.row;
  const set = {
    status: p.target,
    reviewedBy: v.d.decidedBy,
    reviewedAt: v.d.decidedAt,
    resolutionNote: `Owner decision recorded ${v.d.decidedAt} from ${v.d.sideBySide} Q${r.question}: "${r.ownerAnswer}"`,
  };
  if (p.target === "confirmed") {
    if (p.cpsc.description) set.cpscDescription = p.cpsc.description;
    set.recallTitle = p.cpsc.title;
    set.recallDate = p.cpsc.recallDate;
    set.officialNoticeUrl = p.cpsc.officialNoticeUrl;
  }
  return client.patch(r.candidateId).ifRevisionId(rev).set(set);
}

async function apply(decisionsFile, manifestFile, mdFile) {
  const doWrite = has("--write");
  const backupDir = value("--backup-dir");
  if (doWrite && !backupDir) fail("--write needs --backup-dir DIR.");
  const v = await validate(decisionsFile, manifestFile, mdFile);
  printPlan(v);
  if (v.problems.length) {
    v.problems.slice(0, 100).forEach((p) => console.log(`  INVALID ${p}`));
    if (v.problems.length > 100) console.log(`  ... and ${v.problems.length - 100} more`);
    console.log(`\nVALIDATION FAILED: ${v.problems.length} problem(s). Nothing was written.`);
    process.exit(1);
  }
  if (!doWrite) {
    console.log("\nDRY RUN PASSED. Nothing was written.");
    process.exit(0);
  }
  if (v.draft) fail("the manifest is a dry run; its candidates do not exist. Apply against the write run's manifest.");

  await writeGuards();
  const writes = v.plan.filter((p) => !p.already);
  const started = new Date();
  const applyRunId = `apply-${utcStamp(started)}`;
  const dir = join(resolve(backupDir), applyRunId);
  const backupFile = join(dir, "backup-before.json");
  const manifestOut = join(dir, "manifest.json");
  const docs = await byIds(rawClient, writes.map((p) => p.row.candidateId), "");
  const docById = new Map(docs.map((x) => [x._id, x]));
  for (const p of writes) {
    const cur = docById.get(p.row.candidateId);
    if (!cur || cur.status !== "pending") fail(`${p.row.candidateId} changed since validation (status ${cur?.status}).`);
  }
  writeJson(backupFile, docs);
  console.log(`backup: ${backupFile} (${docs.length} candidates)`);
  const out = {
    schemaVersion: 1,
    applyRunId,
    decisionsFile: resolve(decisionsFile),
    searchRunId: v.d.searchRunId,
    sideBySide: v.d.sideBySide,
    backupFile,
    startedAt: started.toISOString(),
    complete: false,
    transactions: [],
    rows: writes.map((p) => ({ question: p.row.question, candidateId: p.row.candidateId, from: "pending", to: p.target })),
  };
  writeJson(manifestOut, out);
  for (let i = 0; i < writes.length; i += CHUNK) {
    const chunk = writes.slice(i, i + CHUNK);
    const tx = client.transaction();
    for (const p of chunk) tx.patch(patchFor(v, p, docById.get(p.row.candidateId)._rev));
    const res = await tx.commit();
    out.transactions.push({ transactionId: res.transactionId, candidateIds: chunk.map((p) => p.row.candidateId) });
    writeJson(manifestOut, out);
    console.log(`  committed ${Math.min(i + CHUNK, writes.length)}/${writes.length} (${res.transactionId})`);
  }
  out.complete = true;
  out.finishedAt = new Date().toISOString();
  writeJson(manifestOut, out);
  console.log(`\nAPPLIED ${writes.length} decision(s). manifest ${manifestOut}`);
  process.exit(await verify(decisionsFile));
}

async function verify(decisionsFile) {
  const d = readJson(decisionsFile);
  const rows = d.decisions ?? [];
  const cur = new Map(
    (await byIds(client, rows.map((r) => r.candidateId), `{_id, status, cpscDescription}`)).map((c) => [c._id, c])
  );
  const bad = [];
  for (const r of rows) {
    const expected = TARGET[r.decision] ?? "pending";
    const c = cur.get(r.candidateId);
    if (!c) bad.push(`Q${r.question} ${r.candidateId}: not found`);
    else if (c.status !== expected) bad.push(`Q${r.question} ${r.candidateId}: status ${c.status}, expected ${expected}`);
  }
  bad.slice(0, 50).forEach((b) => console.log(`  FAIL ${b}`));
  console.log(bad.length ? `VERIFY FAILED: ${bad.length} of ${rows.length} rows` : `VERIFY PASSED: ${rows.length} rows match their answers`);
  return bad.length ? 1 : 0;
}

async function revert(backupFile) {
  const doWrite = has("--write");
  const backup = readJson(backupFile);
  const manifest = readJson(join(dirname(resolve(backupFile)), "manifest.json"));
  const txOf = new Map();
  for (const t of manifest.transactions ?? []) for (const id of t.candidateIds) txOf.set(id, t.transactionId);
  const cur = new Map((await byIds(rawClient, backup.map((x) => x._id), `{_id, _rev}`)).map((c) => [c._id, c]));
  const restore = [];
  const conflicts = [];
  for (const doc of backup) {
    const c = cur.get(doc._id);
    if (!txOf.has(doc._id)) conflicts.push(`${doc._id}: no apply transaction recorded for it`);
    else if (!c) conflicts.push(`${doc._id}: no longer exists`);
    else if (c._rev !== txOf.get(doc._id)) conflicts.push(`${doc._id}: changed since the apply (_rev ${c._rev}, apply wrote ${txOf.get(doc._id)})`);
    else restore.push(doc);
  }
  console.log(`revert ${manifest.applyRunId}${doWrite ? "" : " (DRY RUN)"}: restore ${restore.length}, conflicts ${conflicts.length}`);
  conflicts.forEach((x) => console.log(`  CONFLICT ${x}`));
  if (!doWrite) {
    console.log("DRY RUN: nothing written.");
    process.exit(conflicts.length ? 1 : 0);
  }
  await writeGuards();
  const transactionIds = [];
  for (let i = 0; i < restore.length; i += CHUNK) {
    const tx = client.transaction();
    for (const doc of restore.slice(i, i + CHUNK)) {
      const { _rev, _updatedAt, ...rest } = doc;
      void _rev;
      void _updatedAt;
      tx.createOrReplace(rest);
    }
    const res = await tx.commit();
    transactionIds.push(res.transactionId);
    console.log(`  restored ${Math.min(i + CHUNK, restore.length)}/${restore.length} (${res.transactionId})`);
  }
  const log = join(dirname(resolve(backupFile)), `revert-${utcStamp()}.json`);
  writeJson(log, { applyRunId: manifest.applyRunId, transactionIds, restored: restore.map((x) => x._id), conflicts });
  console.log(`REVERTED ${restore.length}; log ${log}`);
  process.exit(conflicts.length ? 1 : 0);
}

if (has("--revert")) await revert(value("--revert") ?? fail("--revert needs BACKUP."));
else if (has("--verify")) process.exit(await verify(value("--decisions") ?? fail("--verify needs --decisions F.")));
else {
  const decisions = value("--decisions");
  const manifest = value("--manifest");
  const md = value("--side-by-side");
  if (!decisions || !manifest || !md) fail("needs --decisions F --manifest M --side-by-side MD.");
  await apply(decisions, manifest, md);
}
