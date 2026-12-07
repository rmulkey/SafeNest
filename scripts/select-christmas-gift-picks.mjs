#!/usr/bin/env node
/**
 * Compute and freeze the picks for the eight Christmas gift lists.
 *
 * WHY FROZEN
 * Each list's copy is written against its seven picks. If the picks were chosen
 * at render time, a new review or a recall lead could swap a toy and leave a
 * blurb describing a product that is no longer there. So selection runs once,
 * here, against live Sanity, and writes scripts/christmas-gift-picks-2026.json;
 * the seed asserts the published posts match it.
 *
 * THE RULES (scripts/lib/christmas-gift-lists.mjs holds the constants)
 * - Eligible for age N: label covers the whole year [12N, 12N+12] months, starts
 *   no earlier than max(12, 12N-24), no active recall, no pending recall lead,
 *   has an image and an affiliate URL (a /dp/ URL only if its ASIN is `live` in
 *   scripts/direct-link-verification.json), no stranded qualifier fragment, not
 *   already on another Christmas list.
 * - Rank: fitTier(ageWindowFit) desc, safetyScore desc, developmentScore desc,
 *   slug asc — the gift guides' own ranking, imported rather than reimplemented.
 * - Fill ages 5, 4, 3, 2 (fewest eligible first). Within an age, walk the
 *   ranking in snake order (A, B, B, A, ...), A = RULES.FIRST_DEAL[age]. A toy
 *   goes to the list whose turn it is; if that list is full or a cap blocks it,
 *   it goes to the other list; if both are blocked it is skipped. A turn is used
 *   up only when the list whose turn it is takes a toy, so a list that loses a
 *   toy to a cap does not also lose its place in the order.
 * - Caps per list: 7 picks, 2 per brand, 3 per category, 2 shared with any one
 *   existing page (gift guide live picks, other posts' relatedReviews).
 * - A list short of 7 is a failure. Rules are never relaxed to fill it.
 *
 * Read-only against Sanity.
 * Usage: node --import tsx scripts/select-christmas-gift-picks.mjs
 */
import { writeFileSync } from "node:fs";
import { ageWindowFit, fitTier } from "../src/lib/seo/gift-guides.ts";
import { formatAgeRange } from "../src/lib/content/format-age.ts";
import { qualifyClaimText } from "../src/lib/content/qualify-claims.ts";
import {
  CHRISTMAS_LISTS,
  RULES,
  AGE_REASONS,
  yearWindow,
  normalizeBrand,
  eligibility,
  readOnlyClient,
  loadSelectionData,
} from "./lib/christmas-gift-lists.mjs";

const OUT = new URL("./christmas-gift-picks-2026.json", import.meta.url);

const client = await readOnlyClient();
const data = await loadSelectionData(client);
const ctxBase = {
  pendingRecallIds: data.pendingRecallIds,
  directLinkStatus: data.directLinkStatus,
};

const brandKey = (r) => normalizeBrand(r.brand) || `none:${r._id}`;
const categoryKey = (r) => r.category?._id ?? `none:${r._id}`;
const pagesWith = (id) => data.pages.filter((p) => p.ids.has(id));

const state = new Map(
  CHRISTMAS_LISTS.map((list) => [
    list.slug,
    { list, picks: [], brands: new Map(), categories: new Map(), shared: new Map(), poolSize: 0 },
  ])
);

function fits(s, r) {
  if (s.picks.length >= RULES.PICKS) return false;
  if ((s.brands.get(brandKey(r)) ?? 0) >= RULES.MAX_PER_BRAND) return false;
  if ((s.categories.get(categoryKey(r)) ?? 0) >= RULES.MAX_PER_CATEGORY) return false;
  return pagesWith(r._id).every((p) => (s.shared.get(p.page) ?? 0) < RULES.MAX_SHARED_WITH_OTHER_PAGE);
}

function add(s, entry) {
  const r = entry.review;
  s.picks.push(entry);
  s.brands.set(brandKey(r), (s.brands.get(brandKey(r)) ?? 0) + 1);
  s.categories.set(categoryKey(r), (s.categories.get(categoryKey(r)) ?? 0) + 1);
  for (const p of pagesWith(r._id)) s.shared.set(p.page, (s.shared.get(p.page) ?? 0) + 1);
}

const SNAKE = [0, 1, 1, 0];
const picked = new Set();

for (const age of RULES.FILL_ORDER) {
  const window = yearWindow(age);
  const first = RULES.FIRST_DEAL[age];
  const slots = CHRISTMAS_LISTS.filter((l) => l.ageYears === age)
    .sort((a, b) => (a.audience === first ? -1 : 0) - (b.audience === first ? -1 : 0))
    .map((l) => state.get(l.slug));

  const ranked = data.reviews
    .filter((r) => eligibility(r, age, { ...ctxBase, picked }).ok)
    .map((review) => {
      const fit = ageWindowFit(window, review.ageRange);
      return { review, fit, tier: fitTier(fit) };
    })
    .sort(
      (a, b) =>
        b.tier - a.tier ||
        (b.review.safetyScore ?? 0) - (a.review.safetyScore ?? 0) ||
        (b.review.developmentScore ?? 0) - (a.review.developmentScore ?? 0) ||
        a.review.slug.localeCompare(b.review.slug)
    );
  for (const s of slots) s.poolSize = ranked.length;

  let turn = 0;
  for (const entry of ranked) {
    if (slots.every((s) => s.picks.length >= RULES.PICKS)) break;
    const owner = slots[SNAKE[turn % 4]];
    const other = slots[1 - SNAKE[turn % 4]];
    if (fits(owner, entry.review)) {
      add(owner, entry);
      turn++;
    } else if (fits(other, entry.review)) {
      add(other, entry);
    } else {
      continue;
    }
    picked.add(entry.review._id);
  }
}

// Reviews the right age for at least one list but held out for another reason.
const excluded = [];
for (const r of data.reviews) {
  let reason = null;
  for (const age of RULES.FILL_ORDER) {
    const e = eligibility(r, age, ctxBase);
    if (e.ok) {
      reason = null;
      break;
    }
    if (!AGE_REASONS.has(e.reason)) reason ??= e.reason;
  }
  if (reason) excluded.push({ _id: r._id, slug: r.slug, reason });
}

const out = {
  generatedAt: new Date().toISOString(),
  rules: RULES,
  lists: CHRISTMAS_LISTS.map((list) => {
    const s = state.get(list.slug);
    return {
      slug: list.slug,
      ageYears: list.ageYears,
      audience: list.audience,
      poolSize: s.poolSize,
      picks: s.picks.map(({ review: r, fit, tier }, i) => ({
        rank: i + 1,
        _id: r._id,
        slug: r.slug,
        productName: r.productName,
        brand: r.brand ?? null,
        category: r.category?.title ?? null,
        ageRange: r.ageRange,
        ageLabel: formatAgeRange(r.ageRange.minMonths, r.ageRange.maxMonths),
        fit: Math.round(fit * 1000) / 1000,
        fitTier: tier,
        safetyScore: r.safetyScore,
        developmentScore: r.developmentScore,
        motorSkills: r.motorSkills,
        cognitiveSkills: r.cognitiveSkills,
        sensoryEngagement: r.sensoryEngagement,
        materials: r.materials ?? [],
        pros: r.pros ?? [],
        cons: r.cons ?? [],
        chokingHazardAssessment: r.chokingHazardAssessment ?? null,
        qualifiedAssessment: qualifyClaimText(r.chokingHazardAssessment).text,
        affiliateUrl: r.affiliateLinks[0].url,
        sharedWith: pagesWith(r._id).map((p) => ({ page: p.page, shared: s.shared.get(p.page) })),
      })),
    };
  }),
  excluded,
};
const pad = (v, n) => String(v).padEnd(n);
console.log(`reviews ${data.reviews.length} · pending recall leads ${data.pendingRecallIds.size} · pages compared ${data.pages.length}\n`);
console.log(`${pad("list", 38)}${pad("pool", 6)}${pad("picks", 7)}${pad("brands", 8)}${pad("categories", 12)}worst shared page`);
let short = 0;
for (const list of CHRISTMAS_LISTS) {
  const s = state.get(list.slug);
  const worst = [...s.shared.entries()].sort((a, b) => b[1] - a[1])[0];
  console.log(
    `${pad(list.slug, 38)}${pad(s.poolSize, 6)}${pad(s.picks.length, 7)}${pad(s.brands.size, 8)}${pad(s.categories.size, 12)}` +
      (worst ? `${worst[1]}  ${worst[0]}` : "0")
  );
  if (s.picks.length < RULES.PICKS) short++;
}
console.log("");
for (const l of out.lists) {
  console.log(l.slug);
  for (const p of l.picks) {
    console.log(`  ${p.rank}. ${pad(p.slug, 58)} safety ${pad(p.safetyScore, 4)} ${pad(p.category, 12)} ${p.ageLabel}`);
  }
}
console.log(`\nexcluded (${excluded.length}):`);
for (const e of excluded) console.log(`  ${pad(e._id, 62)} ${e.reason}`);
if (short) {
  console.error(`\n${short} list(s) have fewer than ${RULES.PICKS} picks. Rules are not relaxed to fill a list; nothing written.`);
  process.exit(1);
}
writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n");
console.log(`\nwrote ${OUT.pathname}`);
