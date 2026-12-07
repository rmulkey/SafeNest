#!/usr/bin/env node
/**
 * Record one brand's reply (panel idea 6): an image permission, certificates
 * the brand sent, or both, as a private licence log plus the matching image
 * and certificate provenance.
 *
 * WHY
 * The review photos were re-hosted with no licence on record (site review
 * C-01), and certificates go to retailers, not publishers. When a brand says
 * yes, the site needs a record of who said it, the scope, the date and where
 * the letter is kept, before any image credit or certificate wording changes.
 * This script records only what the letter says. It never invents a
 * permission, and it cannot label a stock, AI-generated or illustrative image
 * as the product: the only image kinds are the brand's own written permission
 * and the brand's press or affiliate image library, and a credit line that
 * reads as stock, illustrative or generated is refused.
 *
 * INPUT (one JSON file per reply; blank template in the task folder,
 * recording/brand-response-template.json)
 *   {
 *     "sample": false,                 true: dry run only, --write is refused
 *     "brand": "Melissa & Doug",       must equal each named review's brand
 *     "receivedAt": "YYYY-MM-DD",      a real day, not after today
 *     "grantedBy": "Melissa & Doug, PR team",  organisation and role, no email
 *     "evidence": { "url": "https://…", "file": "where the owners keep the letter" },
 *     "imagePermission": {             or null
 *       "kind": "manufacturer-permission" | "press-library",
 *       "scope": "what the letter allows",
 *       "creditLine": "shown under the image where it is shown large",
 *       "reviews": ["review-slug", …]  each review's main image is covered
 *     },
 *     "certificates": [{
 *       "review": "review-slug",
 *       "document": "Children's Product Certificate",
 *       "certifications": ["ASTM F963"],  strings from that review's certifications
 *       "publishPermitted": false,     true only with written permission to publish
 *       "publicUrl": ""                only when publishPermitted is true
 *     }]
 *   }
 *
 * WHAT IT WRITES (only with --write, in ONE transaction)
 *   - a licenceLog document with id licences.<brand-slug>-<receivedAt>. The
 *     dot makes it readable only with a token, and the dataset is public.
 *     Letters and certificates are never uploaded: asset files are public.
 *   - each covered image asset: source = {name: kind, id: <log id>} and
 *     creditLine when one is given.
 *   - each named certification on the review: certificationEvidence entry
 *     {status: "manufacturer_document", documentReceivedAt, publishPermitted,
 *     logRef (weak), sourceUrl only when publishPermitted}. The page
 *     summarises it as the manufacturer's statement, not a SafeNest finding.
 *   - factorEvidence.certificationPresence becomes manufacturer_reported when
 *     it is unset, no_evidence_found, retailer_reported or secondary_source,
 *     so scripts/check-cert-attribution.mjs does not see "Not found" beside a
 *     sourced attribution. safetyScore, developmentScore and every factor
 *     number are never touched.
 *
 * Refused (exit 1, nothing written): blank brand or grantedBy; an email in
 * grantedBy; a bad or future receivedAt; no https evidence.url and no
 * evidence.file; an image kind other than the two above; a blank scope; a
 * stock, illustrative or generated credit line; a review that does not
 * exist, is another brand's, or (for images) has no main image; an image that
 * already has source or creditLine, or whose metadata says stock or
 * illustrative; a certification not in the review's certifications; a
 * publicUrl without publishPermitted; a log id that already exists.
 *
 * Modes (from the repo, env loaded: set -a; . ./.env.local; set +a):
 *   node scripts/record-brand-response.mjs <reply.json>
 *       dry run (default): print the planned log, image and certificate
 *       changes; exit 1 on any refusal or draft
 *   node scripts/record-brand-response.mjs <reply.json> --write
 *       abort on any refusal, sample or draft; back up the affected docs to
 *       <reply dir>/backups/brand-response-<UTC>.json; re-plan against the
 *       fetched docs; commit ONE transaction with ifRevisionId
 *   node scripts/record-brand-response.mjs --revert <backup.json>
 *       restore every touched path and delete the log, failing closed if
 *       anything changed since the write
 *   node scripts/record-brand-response.mjs --audit
 *       read-only: recorded image sources, licence logs and manufacturer
 *       documents are complete and consistent; exit 1 on any finding
 *
 * Precedent: .agents/tasks/site-review-fixes-2026-12-07/sanity/copy/fix-copy-integrity-2026-12.mjs
 * Needs SANITY_API_TOKEN (the licence log is private).
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createClient } from "@sanity/client";

/** The only image kinds: the brand's own permission or its image library. */
const IMAGE_KINDS = new Set(["manufacturer-permission", "press-library"]);
/** source.name values the audit accepts; safenest-photo is the owners' own photo. */
const SOURCE_NAMES = new Set([...IMAGE_KINDS, "safenest-photo"]);
/** Wording that says the image is not the product itself. */
const NOT_THE_PRODUCT_RE = /\b(stock|illustrat\w*|representative|ai[- ]generated|generated|similar|lookalike)\b/i;
const MANUFACTURER_DOCUMENT = "manufacturer_document";
const RELABELLED = new Set(["no_evidence_found", "retailer_reported", "secondary_source"]);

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

/** Today as YYYY-MM-DD in local time: a reply cannot be dated in the future. */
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

function isHttps(s) {
  try {
    return new URL(s).protocol === "https:";
  } catch {
    return false;
  }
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

const str = (v) => (typeof v === "string" ? v.trim() : "");
const sameBrand = (a, b) => str(a).toLowerCase() === str(b).toLowerCase();
const weakRef = (id) => ({ _type: "reference", _ref: id, _weak: true });

function slugify(s) {
  return str(s)
    .toLowerCase()
    .replace(/&/g, " and ")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function logIdFor(brand, receivedAt) {
  return `licences.${slugify(brand)}-${receivedAt}`;
}

/** Read a dotted path (field or field.sub) from a document. */
function readPath(doc, path) {
  return path.split(".").reduce((v, k) => (v == null ? undefined : v[k]), doc);
}

function readInput(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    console.error(`ABORT: cannot read ${file} as JSON (${err.message}). Nothing was written.`);
    process.exit(1);
  }
}

/** The input with every field normalised; shapes the rest of the script relies on. */
function normalise(input) {
  const ip = input?.imagePermission;
  return {
    sample: input?.sample === true,
    brand: str(input?.brand),
    receivedAt: str(input?.receivedAt),
    grantedBy: str(input?.grantedBy),
    evidenceUrl: str(input?.evidence?.url),
    evidenceFile: str(input?.evidence?.file),
    imagePermission:
      ip && typeof ip === "object"
        ? {
            kind: str(ip.kind),
            scope: str(ip.scope),
            creditLine: str(ip.creditLine),
            reviews: Array.isArray(ip.reviews) ? ip.reviews.map(str) : [],
          }
        : null,
    certificates: (Array.isArray(input?.certificates) ? input.certificates : []).map((c) => ({
      review: str(c?.review),
      document: str(c?.document),
      certifications: Array.isArray(c?.certifications) ? c.certifications.map(str) : [],
      publishPermitted: c?.publishPermitted === true,
      publicUrl: str(c?.publicUrl),
    })),
  };
}

/** Refusals that need only the input file. */
function checkInput(r) {
  const out = [];
  if (!r.brand) out.push("brand is blank");
  if (!r.grantedBy) out.push("grantedBy is blank (record the organisation and role)");
  else if (r.grantedBy.includes("@")) out.push("grantedBy contains an email address; record the organisation and role only");
  const day = today();
  if (!isRealDay(r.receivedAt) || r.receivedAt > day)
    out.push(`receivedAt ${JSON.stringify(r.receivedAt)} is not a real YYYY-MM-DD day on or before ${day}`);
  if (r.evidenceUrl && !isHttps(r.evidenceUrl)) out.push(`evidence.url ${JSON.stringify(r.evidenceUrl)} is not an https URL`);
  if (!r.evidenceUrl && !r.evidenceFile) out.push("no evidence: set evidence.url (https) or evidence.file (where the letter is kept)");
  if (!r.imagePermission && !r.certificates.length) out.push("nothing to record: imagePermission is null and certificates is empty");
  const ip = r.imagePermission;
  if (ip) {
    if (!IMAGE_KINDS.has(ip.kind))
      out.push(
        `imagePermission.kind ${JSON.stringify(ip.kind)} is not manufacturer-permission or press-library (there is no kind for stock, AI-generated or illustrative images)`
      );
    if (!ip.scope) out.push("imagePermission.scope is blank (copy what the letter allows)");
    if (NOT_THE_PRODUCT_RE.test(ip.creditLine))
      out.push(`imagePermission.creditLine ${JSON.stringify(ip.creditLine)} reads as a stock, illustrative or generated image, not the product`);
    const seen = new Set();
    for (const slug of ip.reviews) {
      if (!slug) out.push("imagePermission.reviews has a blank slug");
      else if (seen.has(slug)) out.push(`imagePermission.reviews lists ${slug} twice`);
      seen.add(slug);
    }
  }
  const pairs = new Set();
  r.certificates.forEach((c, i) => {
    const at = `certificates[${i}]${c.review ? ` (${c.review})` : ""}`;
    if (!c.review) out.push(`${at}: review slug is blank`);
    if (!c.document) out.push(`${at}: document is blank (name it, e.g. Children's Product Certificate)`);
    if (!c.certifications.length) out.push(`${at}: certifications is empty`);
    for (const cert of c.certifications) {
      if (!cert) out.push(`${at}: a certification is blank`);
      else if (pairs.has(`${c.review}\n${cert}`)) out.push(`${at}: ${cert} is named twice for this review`);
      pairs.add(`${c.review}\n${cert}`);
    }
    if (c.publicUrl && !c.publishPermitted)
      out.push(`${at}: publicUrl is set but publishPermitted is not true (a certificate is never published without the brand's written permission)`);
    else if (c.publicUrl && !isHttps(c.publicUrl)) out.push(`${at}: publicUrl is not an https URL`);
  });
  return out;
}

/**
 * Everything the reply would change, checked against the fetched documents.
 * ctx: { reviewsBySlug: Map, assetsById: Map, logTaken: string[] }
 */
function plan(r, ctx) {
  const problems = checkInput(r);
  const lines = [];
  const logId = logIdFor(r.brand, r.receivedAt);
  if (ctx.logTaken.length) problems.push(`licence log ${ctx.logTaken.join(" and ")} already exists (one log per brand and day)`);

  const review = (slug, what) => {
    if (!slug) return null;
    const doc = ctx.reviewsBySlug.get(slug);
    if (!doc) {
      problems.push(`${what} ${slug}: review not found`);
      return null;
    }
    if (!sameBrand(doc.brand, r.brand)) {
      problems.push(`${what} ${slug}: review brand is ${JSON.stringify(doc.brand ?? null)}, not ${JSON.stringify(r.brand)}`);
      return null;
    }
    return doc;
  };

  // Images.
  const assets = new Map(); // asset id -> { id, rev, slugs, before, set }
  const coveredReviews = [];
  const ip = r.imagePermission;
  if (ip) {
    for (const slug of ip.reviews) {
      const doc = review(slug, "image for");
      if (!doc) continue;
      coveredReviews.push(doc._id);
      const assetId = doc.mainImage?.asset?._ref;
      if (!assetId) {
        problems.push(`image for ${slug}: review has no mainImage.asset._ref`);
        continue;
      }
      const asset = ctx.assetsById.get(assetId);
      if (!asset) {
        problems.push(`image for ${slug}: asset ${assetId} not found`);
        continue;
      }
      if (asset.source || asset.creditLine) {
        problems.push(`image for ${slug}: asset ${assetId} already has ${asset.source ? "source" : "creditLine"}; recorded provenance is never overwritten`);
        continue;
      }
      const meta = ["title", "description", "originalFilename"].find((f) => NOT_THE_PRODUCT_RE.test(str(asset[f])));
      if (meta) {
        problems.push(`image for ${slug}: asset ${assetId} ${meta} ${JSON.stringify(asset[meta])} reads as a stock, illustrative or generated image`);
        continue;
      }
      const prior = assets.get(assetId);
      if (prior) {
        prior.slugs.push(slug);
        continue;
      }
      const set = { source: { name: ip.kind, id: logId } };
      if (ip.creditLine) set.creditLine = ip.creditLine;
      assets.set(assetId, { id: assetId, rev: asset._rev, slugs: [slug], before: { source: asset.source, creditLine: asset.creditLine }, set });
    }
  }

  // Certificates, merged per review so each review gets one patch.
  const reviews = new Map(); // review id -> { id, rev, slug, work, factorSet, lines }
  r.certificates.forEach((c) => {
    const doc = review(c.review, "certificate for");
    if (!doc) return;
    const missing = c.certifications.filter((cert) => cert && !(doc.certifications ?? []).includes(cert));
    if (missing.length) {
      problems.push(`certificate for ${c.review}: ${missing.map((m) => JSON.stringify(m)).join(", ")} not in the review's certifications ${JSON.stringify(doc.certifications ?? [])}`);
      return;
    }
    let entry = reviews.get(doc._id);
    if (!entry) {
      entry = { id: doc._id, rev: doc._rev, slug: c.review, work: structuredClone(doc.certificationEvidence ?? []), set: {}, lines: [] };
      const fe = doc.factorEvidence;
      const cur = fe?.certificationPresence ?? null;
      if (cur === null || RELABELLED.has(cur)) {
        if (fe && typeof fe === "object") entry.set["factorEvidence.certificationPresence"] = "manufacturer_reported";
        else entry.set.factorEvidence = { certificationPresence: "manufacturer_reported" };
        entry.lines.push(
          `factorEvidence.certificationPresence: ${cur ?? "(unset, shown as the default Manufacturer-reported)"} -> manufacturer_reported`,
          "  evidence label for Certification claims changes to Manufacturer-reported; the stored score and every factor score are unchanged",
          "  (the page's evidence cap and confidence for this factor follow the label: EVIDENCE_SCORE_CAP in src/lib/scoring/evidence-status.ts)"
        );
      } else {
        entry.lines.push(`factorEvidence.certificationPresence: ${cur} is left as it is`);
      }
      reviews.set(doc._id, entry);
    }
    for (const cert of c.certifications) {
      const idx = entry.work.findIndex((e) => e?.certification === cert);
      const old = idx >= 0 ? entry.work[idx] : null;
      const next = {
        ...(old ?? { _key: uniqueKey(slugify(cert) || "cert", entry.work), certification: cert }),
        status: MANUFACTURER_DOCUMENT,
        documentReceivedAt: r.receivedAt,
        publishPermitted: c.publishPermitted,
        logRef: weakRef(logId),
      };
      if (c.publishPermitted && c.publicUrl) next.sourceUrl = c.publicUrl;
      else delete next.sourceUrl;
      if (old) entry.work[idx] = next;
      else entry.work.push(next);
      entry.lines.push(
        `${cert} (${c.document}): ${old ? `status ${old.status ?? "(unset)"}` : "no entry, appended"} -> manufacturer_document, documentReceivedAt ${r.receivedAt}, publishPermitted ${c.publishPermitted}, logRef ${logId}` +
          (next.sourceUrl ? `, sourceUrl ${next.sourceUrl}` : old?.sourceUrl ? `, sourceUrl ${old.sourceUrl} removed (not permitted)` : ", no sourceUrl")
      );
    }
  });
  for (const e of reviews.values()) e.set.certificationEvidence = e.work;

  const logDoc = {
    _id: logId,
    _type: "licenceLog",
    brand: r.brand,
    grantedBy: r.grantedBy,
    receivedAt: r.receivedAt,
    ...(r.evidenceUrl ? { evidenceUrl: r.evidenceUrl } : {}),
    ...(r.evidenceFile ? { evidenceFile: r.evidenceFile } : {}),
    ...(ip
      ? {
          imagePermission: {
            kind: ip.kind,
            scope: ip.scope,
            ...(ip.creditLine ? { creditLine: ip.creditLine } : {}),
            coveredAssets: [...assets.keys()].map((id, i) => ({ _key: `asset-${i + 1}`, ...weakRef(id) })),
            coveredReviews: coveredReviews.map((id, i) => ({ _key: `review-${i + 1}`, ...weakRef(id) })),
          },
        }
      : {}),
    certificates: r.certificates.map((c, i) => ({
      _key: `certificate-${i + 1}`,
      ...(ctx.reviewsBySlug.get(c.review) ? { review: weakRef(ctx.reviewsBySlug.get(c.review)._id) } : {}),
      document: c.document,
      certifications: c.certifications,
      publishPermitted: c.publishPermitted,
    })),
  };
  return { logId, logDoc, assets: [...assets.values()], reviews: [...reviews.values()], problems, lines };
}

function uniqueKey(base, arr) {
  const used = new Set(arr.map((e) => e?._key));
  let key = base;
  for (let n = 2; used.has(key); n++) key = `${base}-${n}`;
  return key;
}

async function fetchContext(r) {
  const slugs = [...new Set([...(r.imagePermission?.reviews ?? []), ...r.certificates.map((c) => c.review)].filter(Boolean))];
  const docs = slugs.length
    ? await client.fetch(`*[_type == "toyReview" && slug.current in $slugs && !(_id in path("drafts.**"))]`, { slugs })
    : [];
  const reviewsBySlug = new Map(docs.map((d) => [d.slug?.current, d]));
  const assetIds = [...new Set(docs.map((d) => d.mainImage?.asset?._ref).filter(Boolean))];
  const assets = assetIds.length ? await client.fetch(`*[_type == "sanity.imageAsset" && _id in $ids]`, { ids: assetIds }) : [];
  const logId = logIdFor(r.brand, r.receivedAt);
  const logTaken = await client.fetch(`*[_id in $ids]._id`, { ids: [logId, `drafts.${logId}`] });
  return { reviewsBySlug, assetsById: new Map(assets.map((a) => [a._id, a])), logTaken, docs, assets };
}

async function draftsFor(ids) {
  if (!ids.length) return [];
  return client.fetch(`*[_id in $ids]._id`, { ids: ids.map((id) => `drafts.${id}`) });
}

function report(p, r) {
  console.log(`brand        : ${r.brand}`);
  console.log(`receivedAt   : ${r.receivedAt}`);
  console.log(`grantedBy    : ${r.grantedBy}`);
  console.log(`evidence     : ${[r.evidenceUrl && `url ${r.evidenceUrl}`, r.evidenceFile && `file ${JSON.stringify(r.evidenceFile)}`].filter(Boolean).join(", ") || "(none)"}`);
  console.log(`licence log  : ${p.logId} (private: the dot makes it readable only with a token)\n`);
  console.log("planned licence log document (create):");
  console.log(JSON.stringify(p.logDoc, null, 2).replace(/^/gm, "  "));
  console.log(`\nimage assets (${p.assets.length}):`);
  if (!p.assets.length) console.log("  none");
  for (const a of p.assets) {
    console.log(`  ${a.id} (main image of ${a.slugs.join(", ")})`);
    console.log(`    source    : (none) -> ${JSON.stringify(a.set.source)}`);
    console.log(`    creditLine: (none) -> ${a.set.creditLine ? JSON.stringify(a.set.creditLine) : "(none given, unchanged)"}`);
  }
  console.log(`\nreviews with certificates (${p.reviews.length}):`);
  if (!p.reviews.length) console.log("  none");
  for (const e of p.reviews) {
    console.log(`  ${e.slug} (${e.id})`);
    for (const l of e.lines) console.log(`    ${l}`);
    console.log("    the page describes each as the manufacturer's statement, not a SafeNest finding");
  }
  if (p.problems.length) {
    console.log("");
    for (const x of p.problems) console.log(`  REFUSED: ${x}`);
  }
}

function transactionFor(p) {
  let tx = client.transaction().create(p.logDoc);
  for (const a of p.assets) tx = tx.patch(client.patch(a.id).ifRevisionId(a.rev).set(a.set));
  for (const e of p.reviews) tx = tx.patch(client.patch(e.id).ifRevisionId(e.rev).set(e.set));
  return tx;
}

const plannedOf = (p) => ({
  log: p.logDoc,
  assets: p.assets.map((a) => ({ id: a.id, set: a.set })),
  reviews: p.reviews.map((e) => ({ id: e.id, set: e.set })),
});

async function dryRun(file) {
  const r = normalise(readInput(file));
  const ctx = await fetchContext(r);
  const p = plan(r, ctx);
  console.log(`dry run: ${resolve(file)}\n`);
  report(p, r);
  const drafts = await draftsFor(p.reviews.map((e) => e.id));
  console.log(`\ndrafts found: ${drafts.length ? `${drafts.join(", ")} (publish or discard them before --write)` : "none"}`);
  console.log(`summary: 1 licence log, ${p.assets.length} image asset(s), ${p.reviews.length} review(s) with certificates, ${p.problems.length} refusal(s)`);
  if (r.sample) console.log("sample: --write is refused");
  if (p.problems.length || drafts.length) {
    console.log(`DRY RUN FAILED: ${p.problems.length} refusal(s)${drafts.length ? ` and ${drafts.length} draft(s)` : ""}. Nothing was written.`);
    return 1;
  }
  console.log("DRY RUN PASSED. Nothing was written.");
  return 0;
}

async function write(file) {
  const input = readInput(file);
  const r = normalise(input);
  if (r.sample) {
    console.error("ABORT: sample: true, so --write is refused. Nothing was written.");
    return 1;
  }
  const first = plan(r, await fetchContext(r));
  if (first.problems.length) {
    first.problems.forEach((x) => console.error(`  REFUSED: ${x}`));
    console.error(`ABORT: ${first.problems.length} refusal(s). Nothing was written.`);
    return 1;
  }
  const drafts = await draftsFor(first.reviews.map((e) => e.id));
  if (drafts.length) {
    console.error(`ABORT: drafts exist for ${drafts.join(", ")}. Publish or discard them first. Nothing was written.`);
    return 1;
  }
  // Back up the docs as they are now, then re-plan against exactly those docs.
  const ctx = await fetchContext(r);
  const p = plan(r, ctx);
  if (p.problems.length || !sameJson(plannedOf(p), plannedOf(first))) {
    p.problems.forEach((x) => console.error(`  REFUSED: ${x}`));
    console.error("ABORT: the documents changed while planning. Nothing was written.");
    return 1;
  }
  const reviewIds = new Set(p.reviews.map((e) => e.id));
  const assetIds = new Set(p.assets.map((a) => a.id));
  const dir = join(dirname(resolve(file)), "backups");
  mkdirSync(dir, { recursive: true });
  const backup = join(dir, `brand-response-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  writeFileSync(
    backup,
    JSON.stringify(
      {
        createdAt: new Date().toISOString(),
        inputFile: resolve(file),
        input,
        assets: ctx.assets.filter((a) => assetIds.has(a._id)),
        reviews: ctx.docs.filter((d) => reviewIds.has(d._id)),
        logId: p.logId,
        planned: plannedOf(p),
      },
      null,
      2
    )
  );
  console.log(`backup: ${backup} (${assetIds.size} assets, ${reviewIds.size} reviews)`);
  const res = await transactionFor(p).commit();
  console.log(`committed transaction ${res.transactionId}: licence log ${p.logId}, ${p.assets.length} image asset(s), ${p.reviews.length} review(s)`);
  console.log("Next: node scripts/record-brand-response.mjs --audit");
  return 0;
}

async function revert(file) {
  if (!file) {
    console.error("--revert needs the backup file path. Nothing was written.");
    return 1;
  }
  const backup = JSON.parse(readFileSync(file, "utf8"));
  const planned = backup.planned ?? {};
  const targets = [
    ...(planned.assets ?? []).map((t) => ({ ...t, before: (backup.assets ?? []).find((d) => d._id === t.id) })),
    ...(planned.reviews ?? []).map((t) => ({ ...t, before: (backup.reviews ?? []).find((d) => d._id === t.id) })),
  ];
  const drafts = await draftsFor((planned.reviews ?? []).map((t) => t.id));
  if (drafts.length) {
    console.error(`ABORT: drafts exist for ${drafts.join(", ")}. Publish or discard them first. Nothing was reverted.`);
    return 1;
  }
  const ids = targets.map((t) => t.id);
  const current = new Map((ids.length ? await client.fetch(`*[_id in $ids]`, { ids }) : []).map((d) => [d._id, d]));
  const log = await client.fetch(`*[_id == $id][0]`, { id: backup.logId });
  const conflicts = [];
  // Fail closed: every touched path must still hold exactly what the write produced.
  if (!log) conflicts.push(`licence log ${backup.logId} no longer exists`);
  else {
    const body = Object.fromEntries(Object.entries(log).filter(([k]) => !["_rev", "_createdAt", "_updatedAt"].includes(k)));
    if (!sameJson(body, planned.log)) conflicts.push(`licence log ${backup.logId} changed since the write`);
  }
  for (const t of targets) {
    const cur = current.get(t.id);
    if (!cur) conflicts.push(`${t.id} no longer exists`);
    else if (!t.before) conflicts.push(`${t.id} is not in the backup`);
    else for (const [path, value] of Object.entries(t.set)) if (!sameJson(readPath(cur, path), value)) conflicts.push(`${t.id} ${path} changed since the write`);
  }
  if (conflicts.length) {
    conflicts.forEach((c) => console.error(`  CONFLICT ${c}`));
    console.error("ABORT: nothing reverted.");
    return 1;
  }
  let tx = client.transaction();
  for (const t of targets) {
    const set = {};
    const unset = [];
    for (const path of Object.keys(t.set)) {
      const before = readPath(t.before, path);
      if (before === undefined) unset.push(path);
      else set[path] = before;
    }
    let patch = client.patch(t.id).ifRevisionId(current.get(t.id)._rev);
    if (Object.keys(set).length) patch = patch.set(set);
    if (unset.length) patch = patch.unset(unset);
    tx = tx.patch(patch);
  }
  tx = tx.delete(backup.logId);
  const res = await tx.commit();
  console.log(`reverted in transaction ${res.transactionId}: ${targets.length} document(s) restored, licence log ${backup.logId} deleted`);
  return 0;
}

async function audit() {
  const data = await client.fetch(`{
    "reviews": *[_type == "toyReview"]{_id, "asset": mainImage.asset._ref, certificationEvidence},
    "blogs": *[_type == "blogPost"]{_id, "assets": body[_type == "image"].asset._ref},
    "logs": *[_type == "licenceLog"]{_id, brand, grantedBy, receivedAt, evidenceUrl, evidenceFile}
  }`);
  const refs = new Set([
    ...data.reviews.map((d) => d.asset),
    ...data.blogs.flatMap((b) => b.assets ?? []),
  ].filter(Boolean));
  const assets = refs.size
    ? await client.fetch(`*[_type == "sanity.imageAsset" && _id in $ids]{_id, source, creditLine, title, description, originalFilename}`, { ids: [...refs] })
    : [];
  const findings = [];
  const logs = new Map(data.logs.map((l) => [l._id, l]));
  const complete = (l) => Boolean(str(l.brand) && str(l.grantedBy) && str(l.receivedAt) && (str(l.evidenceUrl) || str(l.evidenceFile)));
  for (const l of data.logs) if (!complete(l)) findings.push(`licence log ${l._id} lacks brand, grantedBy, receivedAt or evidence`);
  let recorded = 0;
  for (const a of assets) {
    const name = str(a.source?.name);
    if (name) {
      recorded++;
      if (!SOURCE_NAMES.has(name)) findings.push(`asset ${a._id} source.name ${JSON.stringify(name)} is not manufacturer-permission, press-library or safenest-photo`);
      else if (IMAGE_KINDS.has(name)) {
        const l = logs.get(a.source?.id);
        if (!l) findings.push(`asset ${a._id} source.id ${JSON.stringify(a.source?.id ?? null)} names no licence log`);
        else if (!complete(l)) findings.push(`asset ${a._id} licence log ${l._id} is incomplete`);
      }
    } else if (str(a.creditLine)) {
      findings.push(`asset ${a._id} shows creditLine ${JSON.stringify(a.creditLine)} with no recorded source`);
    }
    for (const f of ["source.name", "creditLine", "title", "description", "originalFilename"]) {
      const v = str(readPath(a, f));
      if (NOT_THE_PRODUCT_RE.test(v)) findings.push(`asset ${a._id} ${f} ${JSON.stringify(v)} reads as a stock, illustrative or generated image`);
    }
  }
  let documents = 0;
  for (const d of data.reviews) {
    for (const e of d.certificationEvidence ?? []) {
      if (e?.status !== MANUFACTURER_DOCUMENT) continue;
      documents++;
      const at = `${d._id} ${e.certification ?? "(no certification)"}`;
      if (!e.documentReceivedAt) findings.push(`${at}: manufacturer document has no documentReceivedAt`);
      if (!logs.has(e.logRef?._ref)) findings.push(`${at}: logRef ${JSON.stringify(e.logRef?._ref ?? null)} names no licence log`);
      if (e.sourceUrl && e.publishPermitted !== true) findings.push(`${at}: sourceUrl is set but publishPermitted is not true`);
    }
  }
  console.log(`audit: ${refs.size} referenced image assets (${assets.length} found), ${data.reviews.length} reviews, ${data.blogs.length} blog posts`);
  console.log(`licence logs: ${data.logs.length}; recorded assets: ${recorded}; manufacturer documents: ${documents}`);
  findings.forEach((f) => console.log(`  FINDING ${f}`));
  console.log(findings.length ? `AUDIT FAILED: ${findings.length} finding(s)` : "AUDIT PASSED");
  return findings.length ? 1 : 0;
}

const argv = process.argv.slice(2);
if (argv[0] === "--revert") process.exit(await revert(argv[1]));
if (argv[0] === "--audit") process.exit(await audit());
const file = argv.find((a) => !a.startsWith("--"));
if (!file) {
  console.error(
    "usage: node scripts/record-brand-response.mjs <reply.json> [--write]\n       node scripts/record-brand-response.mjs --revert <backup.json>\n       node scripts/record-brand-response.mjs --audit"
  );
  process.exit(2);
}
if (argv.includes("--write")) process.exit(await write(file));
process.exit(await dryRun(file));
