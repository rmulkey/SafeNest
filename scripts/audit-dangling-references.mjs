#!/usr/bin/env node
/**
 * Fail when any document in the dataset references a document that does not
 * exist.
 *
 * WHY THIS EXISTS
 * An earlier session built post→review references from a `review-` + slug
 * pattern and left 15 dangling references in one post: review _ids are not
 * slug-derived. Sanity accepts a reference to a missing document without
 * complaint, and the page then quietly renders fewer toys. This scans every
 * document, drafts included, so a bad reference shows up before a reader finds
 * the gap.
 *
 * Weak references (`_weak: true`) may legitimately dangle and are counted
 * separately; they do not fail the check.
 *
 * Read-only. Usage (env loaded): node scripts/audit-dangling-references.mjs
 */
import { createClient } from "@sanity/client";

const TOKEN = process.env.SANITY_API_TOKEN || process.env.SANITY_API_WRITE_TOKEN;
if (!TOKEN) {
  console.error("SANITY_API_TOKEN is not set (drafts need a token). Run: set -a; . /Users/mulkeyr/SafetyNest/.env.local; set +a");
  process.exit(2);
}
const client = createClient({
  projectId: "ofvgjgsi",
  dataset: "production",
  apiVersion: "2024-01-01",
  useCdn: false,
  token: TOKEN,
  perspective: "raw",
});

const docs = await client.fetch(`*[!(_id in path("_.**"))]`);

/** _ref -> [{ from, path }] */
const refs = new Map();
let weak = 0;
function walk(node, from, path) {
  if (Array.isArray(node)) {
    node.forEach((v, i) => walk(v, from, `${path}[${v?._key ? `_key=="${v._key}"` : i}]`));
    return;
  }
  if (!node || typeof node !== "object") return;
  if (typeof node._ref === "string") {
    if (node._weak === true) weak++;
    else {
      if (!refs.has(node._ref)) refs.set(node._ref, []);
      refs.get(node._ref).push({ from, path: path || "(root)" });
    }
  }
  for (const [k, v] of Object.entries(node)) {
    if (v && typeof v === "object") walk(v, from, path ? `${path}.${k}` : k);
  }
}
for (const d of docs) walk(d, d._id, "");

const ids = [...refs.keys()];
const found = new Set();
for (let i = 0; i < ids.length; i += 150) {
  const chunk = ids.slice(i, i + 150);
  for (const id of await client.fetch(`*[_id in $ids]._id`, { ids: chunk })) found.add(id);
}
const dangling = ids.filter((id) => !found.has(id));

console.log(`docs scanned ${docs.length} · distinct refs ${ids.length} · weak ${weak} · dangling ${dangling.length}`);
if (dangling.length) {
  let shown = 0;
  for (const id of dangling) {
    for (const r of refs.get(id)) {
      if (shown++ >= 20) break;
      console.log(`  ${id}  <- ${r.from}  ${r.path}`);
    }
    if (shown >= 20) break;
  }
  process.exit(1);
}
console.log("0 dangling references");
