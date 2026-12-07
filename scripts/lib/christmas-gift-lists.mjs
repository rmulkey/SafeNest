/**
 * The eight Christmas gift lists: which lists exist, the rules that fill them,
 * the one paragraph that tells readers how they were filled, and the text
 * helpers the overlap guards measure copy with.
 *
 * WHY ONE MODULE
 * The selection script, the list audit, the render check and the seed all need
 * the same rules and the same sentence. The sentence in particular is a claim
 * about how the lists were built ("filled from the same ranking by taking
 * turns, so the two share no toys"), and a claim retyped in four places drifts
 * from the code it describes. selectionNote() is the only place that wording
 * lives; everything else imports it.
 *
 * Gender: the boys' and girls' lists for an age are filled from one ranking by
 * taking turns. No rule here looks at, or assigns, anything by gender, and the
 * selection note says exactly that.
 *
 * Imports qualify-claims.ts, so callers run under `node --import tsx`.
 */
import { qualifyClaimText } from "../../src/lib/content/qualify-claims.ts";

/** Priority order. It is also the publish-stamp order used by the seed. */
export const CHRISTMAS_LISTS = [
  [2, "boys", "gifts-for-2-year-olds"],
  [2, "girls", "gifts-for-2-year-olds"],
  [3, "boys", "gifts-for-3-year-olds"],
  [3, "girls", "gifts-for-3-year-olds"],
  [4, "boys", "gifts-for-4-to-6-year-olds"],
  [4, "girls", "gifts-for-4-to-6-year-olds"],
  [5, "boys", "gifts-for-4-to-6-year-olds"],
  [5, "girls", "gifts-for-4-to-6-year-olds"],
].map(([ageYears, audience, guideSlug]) => {
  const noun = audience === "boys" ? "Boys" : "Girls";
  const other = audience === "boys" ? "girls" : "boys";
  return {
    slug: `christmas-gifts-for-${ageYears}-year-old-${audience}`,
    title: `Top 7 Christmas Gifts for ${ageYears}-Year-Old ${noun} (2026)`,
    ageYears,
    audience,
    siblingSlug: `christmas-gifts-for-${ageYears}-year-old-${other}`,
    guideSlug,
  };
});

export const CHRISTMAS_SLUGS = CHRISTMAS_LISTS.map((l) => l.slug);

export const RULES = {
  PICKS: 7,
  MAX_PER_BRAND: 2,
  MAX_PER_CATEGORY: 3,
  /** Picks one list may share with any single existing page (gift guide or post). */
  MAX_SHARED_WITH_OTHER_PAGE: 2,
  MAX_COPY_JACCARD: 0.1,
  MIN_SHARED_SENTENCE_WORDS: 10,
  /** Fewest eligible toys first: filling 2→5 left the 5-year-old boys' list one short. */
  FILL_ORDER: [5, 4, 3, 2],
  /** Which list takes the first turn at each age, alternating so neither always gets the top toy. */
  FIRST_DEAL: { 2: "boys", 3: "girls", 4: "boys", 5: "girls" },
  SEASON: { startMonthDay: "11-01", endMonthDay: "12-25" },
};

/** The year from a child's Nth birthday to their next, in months. */
export function yearWindow(age) {
  return { minMonths: 12 * age, maxMonths: 12 * age + 12 };
}

/**
 * The youngest a label may start for age N. Without it 6–36 month baby toys fill
 * the 2-year lists and 12–72 month toddler trucks fill the 5-year lists.
 */
export function labelFloorMonths(age) {
  return Math.max(12, 12 * age - 24);
}

/** Brand key for the per-list cap: "LEGO DUPLO" and "LEGO" are one brand. */
export function normalizeBrand(brand) {
  if (typeof brand !== "string") return "";
  const out = brand.replace(/\s*\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  return /^lego/i.test(out) ? "LEGO" : out;
}

/** Reasons that only say the toy is the wrong age, not that something is wrong with it. */
export const AGE_REASONS = new Set(["label-does-not-cover-year", "label-starts-below-floor", "no-age-label"]);

/**
 * A stranded qualifier fragment such as "testing.+." or "testing. 1+." (grammar
 * review G-01). qualifyClaimText leaves these behind on two reviews; a review
 * that renders one is not featured until the qualifier is fixed (orchestrator
 * addendum, 2026-12-07).
 */
const STRANDED_FRAGMENT = /(?:^|[.!?])\s*[^A-Za-z\s.!?]*\+[^A-Za-z\s.!?]*[.!?](?=\s|$)/;

export function hasStrandedFragment(review) {
  const texts = [
    review.chokingHazardAssessment,
    ...(review.pros ?? []),
    ...(review.cons ?? []),
    ...(review.materials ?? []),
  ];
  return texts.some((t) => typeof t === "string" && STRANDED_FRAGMENT.test(qualifyClaimText(t).text));
}

/**
 * Whether a review may go on a list for `age`, and the first reason it may not.
 *
 * ctx: { pendingRecallIds: Set<_id>, directLinkStatus: Map<ASIN, status>,
 *        picked?: Set<_id> }  (picked = already on another Christmas list)
 */
export function eligibility(review, age, ctx) {
  const { minMonths, maxMonths } = yearWindow(age);
  const range = review.ageRange;
  if (!range || !Number.isFinite(range.minMonths) || !Number.isFinite(range.maxMonths)) {
    return { ok: false, reason: "no-age-label" };
  }
  if (!(range.minMonths <= minMonths && range.maxMonths >= maxMonths)) {
    return { ok: false, reason: "label-does-not-cover-year" };
  }
  if (range.minMonths < labelFloorMonths(age)) {
    return { ok: false, reason: "label-starts-below-floor" };
  }
  if (review.hasActiveRecall === true) return { ok: false, reason: "active-recall" };
  if (ctx.pendingRecallIds?.has(review._id)) return { ok: false, reason: "pending-recall-lead" };
  if (!review.hasImage) return { ok: false, reason: "no-image" };
  const url = review.affiliateLinks?.[0]?.url;
  if (!url) return { ok: false, reason: "no-affiliate-url" };
  if (/\/dp\//.test(url)) {
    const asin = url.match(/\/dp\/([A-Z0-9]{10})/i)?.[1];
    const status = asin ? ctx.directLinkStatus?.get(asin) : undefined;
    // "blocked" is Amazon's robot check: the link was not verified either way.
    if (status !== "live") return { ok: false, reason: `direct-link-${status ?? "unverified"}` };
  }
  if (hasStrandedFragment(review)) return { ok: false, reason: "stranded-qualifier-fragment" };
  if (ctx.picked?.has(review._id)) return { ok: false, reason: "on-another-christmas-list" };
  return { ok: true, reason: null };
}

const ORDINALS = { 2: "second", 3: "third", 4: "fourth", 5: "fifth", 6: "sixth" };
const FLOORS = { 12: "one year", 24: "two years", 36: "three years" };

/**
 * The canonical paragraph every list prints about how it was chosen. This is
 * the only copy of this wording. US spelling ("labeled", grammar review G-12).
 */
export function selectionNote(list) {
  const n = list.ageYears;
  const floor = FLOORS[labelFloorMonths(n)];
  const other = list.audience === "boys" ? "girls'" : "boys'";
  if (!ORDINALS[n] || !ORDINALS[n + 1] || !floor) {
    throw new Error(`selectionNote: no wording for age ${n}`);
  }
  return (
    `Every toy on this list carries a manufacturer age label covering the whole year from a child's ${ORDINALS[n]} birthday to their ${ORDINALS[n + 1]}, and none is labeled from younger than ${floor}. ` +
    `We ranked them by how closely that label fits a ${n}-year-old, then by our safety score, and allowed no more than two from one brand or three of one kind of play. ` +
    `The picks were chosen that way, on developmental fit and safety, and not on whether a toy is meant for a boy or a girl. ` +
    `This list and our ${other} list for ${n}-year-olds were filled from the same ranking by taking turns, so the two share no toys. ` +
    `No toy appears on more than one of our Christmas lists, and no more than two of these seven appear on any other list on this site.`
  );
}

/**
 * The one line every list prints above its picks once "how we chose" moves
 * below them (expert panel idea 4(a)), followed by a jump link to that section.
 * Canonical like selectionNote(): this is the only copy, the content patch and
 * the guards import it, and the copy-overlap check removes it before scoring.
 */
export function selectionSummary() {
  return "Picked on age-label fit and our editorial safety score, not on whether a toy is meant for a boy or a girl.";
}

/** Link text after selectionSummary(), pointing at #how-we-chose-these-seven. */
export const SELECTION_SUMMARY_LINK_TEXT = "How we chose these seven ↓";

// ── Text helpers for the copy-overlap guard ──────────────────────────────────

/** Plain text of a Portable Text body: block children only, one line per block. */
export function bodyText(portableBody) {
  if (!Array.isArray(portableBody)) return "";
  return portableBody
    .filter((b) => b?._type === "block")
    .map((b) => (b.children ?? []).map((c) => c?.text ?? "").join(""))
    .join("\n");
}

/** Remove every occurrence of each canonical string, so shared boilerplate is not scored as copied prose. */
export function removeCanonical(text, canonicalStrings) {
  let out = text;
  for (const s of canonicalStrings) if (s) out = out.split(s).join(" ");
  return out;
}

function words(text) {
  return text
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[^\p{L}\p{N}'\s]+/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** Word n-gram shingles (default 5), lowercased, punctuation stripped except apostrophes. */
export function shingles(text, n = 5) {
  const w = words(text);
  const out = new Set();
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(" "));
  return out;
}

export function jaccard(a, b) {
  if (a.size === 0 && b.size === 0) return 0;
  let inter = 0;
  for (const s of a) if (b.has(s)) inter++;
  return inter / (a.size + b.size - inter);
}

/**
 * Sentences: split where . ! or ? is followed by whitespace. Block boundaries
 * (newlines from bodyText) also end a sentence, so a heading is not glued to
 * the paragraph after it.
 */
export function sentences(text) {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

export function wordCount(sentence) {
  return words(sentence).length;
}

// ── Shared data loading (read-only) ──────────────────────────────────────────

export const REVIEW_PROJECTION = `{
  _id, productName, brand, "slug": slug.current, ageRange,
  "category": category->{_id, title},
  safetyScore, developmentScore, motorSkills, cognitiveSkills, sensoryEngagement,
  materials, pros, cons, chokingHazardAssessment, hasActiveRecall, recallCheckedAt,
  "hasImage": defined(mainImage.asset), affiliateLinks
}`;

/** The read-only Sanity client every Christmas-list script uses. */
export async function readOnlyClient() {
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

/**
 * Everything selection and audit need, from live data: every published review,
 * pending recall leads, the /dp/ verification record, each gift guide's live
 * picks, and every blogPost other than the eight Christmas lists.
 */
export async function loadSelectionData(client) {
  const { readFileSync } = await import("node:fs");
  const { GIFT_GUIDES, getGiftGuideProducts } = await import("../../src/lib/seo/gift-guides.ts");
  const reviews = await client.fetch(
    `*[_type == "toyReview" && !(_id in path("drafts.**"))] ${REVIEW_PROJECTION} | order(slug asc)`
  );
  const pending = await client.fetch(
    `*[_type == "recallMatchCandidate" && status == "pending"].review._ref`
  );
  const posts = await client.fetch(
    `*[_type == "blogPost" && !(_id in path("drafts.**")) && !(slug.current in $xmas)]{
       _id, "slug": slug.current, "ids": relatedReviews[]._ref, body
     } | order(slug asc)`,
    { xmas: CHRISTMAS_SLUGS }
  );
  const verification = JSON.parse(
    readFileSync(new URL("../direct-link-verification.json", import.meta.url), "utf8")
  );
  const pages = [];
  for (const guide of GIFT_GUIDES) {
    const picks = await getGiftGuideProducts(guide);
    pages.push({ page: `gift-guide:${guide.slug}`, ids: new Set(picks.map((p) => p._id)) });
  }
  for (const p of posts) {
    const ids = (p.ids ?? []).filter(Boolean);
    if (ids.length) pages.push({ page: `blog:${p.slug}`, ids: new Set(ids) });
  }
  return {
    reviews,
    reviewsById: new Map(reviews.map((r) => [r._id, r])),
    pendingRecallIds: new Set(pending.filter(Boolean)),
    directLinkStatus: new Map(verification.map((v) => [v.asin, v.status])),
    pages,
    posts,
  };
}
