/**
 * Canonical vocabulary for describing evidence quality.
 *
 * WHY THIS EXISTS
 * SafeNest is a child-safety publication. Overstating how a product was
 * evaluated is the most damaging mistake this site can make, so the wording used
 * to describe our work is centralised here rather than hand-written per page.
 * That makes unsupported claims hard to reintroduce by accident and easy to test.
 *
 * WHAT SAFENEST ACTUALLY DOES (as of this module's authorship)
 *  - Editorial assessment of publicly available information.
 *  - Recall lookups against the CPSC's public recall API.
 *  - Recording of manufacturer-reported materials and certifications.
 *
 * WHAT SAFENEST DOES NOT DO
 *  - Laboratory testing of any kind.
 *  - Physical destructive or compliance testing.
 *  - Certification of products.
 *  - Employ credentialed product-safety experts (the site is run by parents).
 *
 * Therefore the words "expert reviewed", "lab tested", "certified safe",
 * "proven safe", and "CPSC approved" MUST NOT appear in site copy. See
 * `src/lib/content/claims.test.ts`, which fails the build-time test suite if they
 * reappear.
 */

// Relative, not "@/": plain-node scripts import this module under tsx.
import {
  claimableSearchWindow,
  recordedSearchWindow,
  type StoredRecallSearch,
} from "../recalls/search-window";

/**
 * How SafeNest describes its own review work. Accurate and restrained: the
 * research is real and genuinely useful, it simply is not expert or laboratory
 * work.
 */
export const REVIEW_METHOD_LABEL = "parent-researched";
export const REVIEW_METHOD_LABEL_TITLE = "Parent-researched";

/** Longer form for hero/marketing contexts. */
export const REVIEW_METHOD_SENTENCE =
  "Independently researched by parents using publicly available safety information.";

/** Phrases that are banned from user-facing copy, with the reason. */
export const PROHIBITED_CLAIMS: ReadonlyArray<{
  pattern: RegExp;
  reason: string;
}> = [
  {
    pattern: /\bexpert[\s-]*review(ed|s)?\b/i,
    reason:
      "No named, credentialed reviewer with a documented review record exists.",
  },
  {
    pattern: /\b(independent\s+)?lab(oratory)?[\s-]*test(ed|ing)?\b/i,
    reason: "SafeNest performs no laboratory testing and holds no lab reports.",
  },
  {
    pattern: /\bcertified\s+safe\b/i,
    reason: "SafeNest does not certify products.",
  },
  {
    pattern: /\b(proven|guaranteed)\s+safe\b/i,
    reason: "Safety cannot be guaranteed; no testing supports the claim.",
  },
  {
    pattern: /\bCPSC[\s-]*approved\b/i,
    reason:
      "The CPSC does not approve products; it publishes regulations and recalls.",
  },
  {
    pattern: /\bmeets\s+all\s+safety\s+standards\b/i,
    reason: "Unverifiable blanket compliance claim.",
  },
  {
    pattern: /\bclinically\s+proven\b/i,
    reason: "No clinical evidence is held.",
  },
  // ─── Added after these slipped past the first pass ─────────────────────────
  // The initial pattern set missed live homepage copy claiming SafeNest runs the
  // small-parts test, confirms standards compliance, and flags recalls within 24
  // hours. Physical-test and verification verbs are now covered explicitly.
  {
    pattern: /\b(run|runs|perform|performs|conduct|conducts|we do)\s+(the\s+)?small[\s-]*parts?\s+test\b/i,
    reason:
      "SafeNest performs no physical small-parts testing. It reviews published dimensions, construction details, and warnings.",
  },
  {
    pattern: /\bwe\s+(confirm|verify|validate)\s+(which\s+)?(recognized\s+)?(standards?|certifications?|compliance)\b/i,
    reason:
      "SafeNest does not verify certification compliance; it records and attributes manufacturer or retailer claims.",
  },
  {
    pattern: /\b(track|monitor|check)(s|ing)?\s+(CPSC\s+)?recall\s+feeds?\s+daily\b/i,
    reason:
      "Recall coverage is only as current as the last successful sync, which is published on the recalls page.",
  },
  {
    pattern: /\bwithin\s+24\s+hours\b/i,
    reason:
      "No mechanism guarantees a 24-hour response window, so the promise is unverifiable.",
  },
  {
    pattern: /\bstandards?\s+we\s+evaluate\s+against\b/i,
    reason:
      "SafeNest does not evaluate products against safety standards; it records claims made about them.",
  },
  {
    pattern: /\bwe\s+(physically\s+)?test(ed|s)?\s+(every|each|all|the)\b/i,
    reason: "SafeNest performs no physical product testing.",
  },
  // ─── Third pass: found live on /guides and /transparency ───────────────────
  {
    pattern: /\bexpert[\s-]*curat(ed|ion)\b/i,
    reason:
      "No credentialed expert curates the guides; they are parent-researched.",
  },
  {
    pattern: /\bsafety experts?\b/i,
    reason: "SafeNest employs no product-safety experts.",
  },
  {
    pattern: /\bindependently tested\b/i,
    reason: "SafeNest performs and commissions no independent testing.",
  },
  {
    pattern: /\bprofessionally assessed\b/i,
    reason: "Assessments are made by parents, not professionals.",
  },
  {
    pattern: /\bhigher scores? indicate safer\b/i,
    reason:
      "Scores are editorial assessments of available information, not measurements of absolute safety.",
  },
  // ─── Absolute safety verdicts in content ──────────────────────────────────
  // Legacy review text is qualified at render time by
  // src/lib/content/qualify-claims.ts; these patterns stop the raw phrasing from
  // being written into components or templates.
  {
    pattern: /\bno choking hazard\b/i,
    reason:
      "A no-choking-hazard verdict requires physical testing SafeNest does not perform.",
  },
  {
    pattern: /\bsafe from birth\b/i,
    reason:
      "Age suitability must be attributed to the manufacturer's labelling, not asserted.",
  },
  {
    pattern: /\bsafe for\s+\d+\s*(m\b|mo\b|months?\b|years?\b)/i,
    reason:
      "Age suitability must be attributed to the manufacturer's labelling, not asserted.",
  },
  {
    pattern: /\b(completely|totally|100%|entirely)\s+safe\b/i,
    reason: "No available evidence can support an absolute safety claim.",
  },
  {
    pattern: /\bcertified by SafeNest\b/i,
    reason: "SafeNest certifies nothing.",
  },
];

/**
 * Words that invert a claim. "Not independently laboratory tested" is exactly the
 * kind of honest disclosure this module exists to encourage, so a prohibited
 * phrase immediately preceded by a negation is permitted.
 */
const NEGATION = /\b(no|not|never|without|non|neither|nor|isn't|aren't|doesn't|don't|cannot|can't)\b[^.!?;]{0,40}$/i;

/**
 * Scan a string for prohibited safety claims.
 *
 * Negated occurrences are allowed, so "Not independently laboratory tested by
 * SafeNest" passes while "Backed by independent laboratory testing" fails.
 * Returns the offending phrases with reasons so tests and CI report clearly.
 */
export function findProhibitedClaims(
  text: string
): Array<{ match: string; reason: string }> {
  const found: Array<{ match: string; reason: string }> = [];
  for (const { pattern, reason } of PROHIBITED_CLAIMS) {
    // Scan every occurrence, not just the first, so a negated mention earlier in
    // the text cannot mask a genuine violation later.
    const global = new RegExp(pattern.source, pattern.flags.includes("g") ? pattern.flags : pattern.flags + "g");
    for (const m of text.matchAll(global)) {
      const preceding = text.slice(Math.max(0, m.index - 60), m.index);
      if (NEGATION.test(preceding)) continue;
      found.push({ match: m[0], reason });
      break;
    }
  }
  return found;
}

// ─── Evidence status vocabulary ─────────────────────────────────────────────────

/**
 * The provenance of a given piece of information on a review page. Rendering the
 * provenance alongside the fact is what keeps manufacturer claims, regulatory
 * data, and our own opinion from blurring together.
 */
export type EvidenceSource =
  | "manufacturer-reported"
  | "public-regulatory"
  | "editorial-assessment"
  | "first-hand-documented"
  | "unverified";

export const EVIDENCE_LABELS: Record<EvidenceSource, string> = {
  "manufacturer-reported": "Manufacturer-reported",
  "public-regulatory": "Public regulatory data",
  "editorial-assessment": "SafeNest editorial assessment",
  "first-hand-documented": "First-hand observation",
  unverified: "Not independently verified",
};

export const EVIDENCE_EXPLANATIONS: Record<EvidenceSource, string> = {
  "manufacturer-reported":
    "Stated by the manufacturer or seller. SafeNest has not independently confirmed it.",
  "public-regulatory":
    "Sourced from public regulatory data such as the CPSC recall database.",
  "editorial-assessment":
    "SafeNest's own judgement based on publicly available information. It is an editorial opinion, not a test result.",
  "first-hand-documented":
    "Observed directly by a SafeNest reviewer and documented on this page.",
  unverified:
    "SafeNest could not independently verify this. Treat it as unconfirmed.",
};

/** Standing disclaimer for the absence of laboratory testing. */
export const NO_LAB_TESTING_NOTICE =
  "Not independently laboratory tested by SafeNest.";

/**
 * How to describe a reported certification.
 *
 * Every claim used to read "Manufacturer reports compliance with …", including
 * claims read off a retailer listing. The site's published evidence model
 * separates the two ("Retailer-reported: taken from a retailer listing, which is
 * often less reliable than the manufacturer's own documentation"), so a claim
 * recorded as retailer-reported says so. With no recorded status the wording is
 * unchanged, which keeps every existing review rendering exactly as before.
 */
export function certificationClaimLabel(
  certification: string,
  status?: string | null
): string {
  if (status === "retailer_reported") {
    return `${certification} (reported on a retailer listing)`;
  }
  /*
   * A claim we cannot attribute to anyone.
   *
   * 132 reviews list certifications that were written directly into the seed
   * scripts — `certifications: ['ASTM F963', 'CPSIA compliant', 'EN-71']` — with
   * no source recorded anywhere. Rendering those as "Manufacturer reports
   * compliance with ASTM F963" states something nobody checked: that the
   * manufacturer made the claim. Saying the source is missing is the only
   * accurate description available, and it is the same position the site already
   * takes elsewhere ("Absence of information is not evidence of safety").
   */
  if (status === "no_evidence_found") {
    return `${certification} (no source on file)`;
  }
  if (status === MANUFACTURER_DOCUMENT_STATUS) {
    return `${certification} (in a manufacturer document on file with SafeNest; this is the manufacturer's statement, not a SafeNest finding)`;
  }
  return `Manufacturer reports compliance with ${certification}`;
}

/**
 * A certificate the brand sent us, such as a Children's Product Certificate,
 * recorded by scripts/record-brand-response.mjs.
 *
 * Certificate-level only. It is NOT an EvidenceStatus: the factor-level
 * statuses in src/lib/scoring/evidence-status.ts are unchanged, so no cap,
 * weight or score can move because of it. The page summarises the document as
 * the manufacturer's statement, never as a SafeNest finding, and the document
 * itself is never published without the brand's written permission.
 */
export const MANUFACTURER_DOCUMENT_STATUS = "manufacturer_document";

/** Statuses that name where a claim actually came from. */
const SOURCED_CERT_STATUSES = new Set([
  "verified_documentation",
  "manufacturer_reported",
  "retailer_reported",
  "secondary_source",
  MANUFACTURER_DOCUMENT_STATUS,
]);

/**
 * Whether a certification claim can be attributed to a source at all.
 *
 * Drives the wording under the certification list: describing claims as
 * "manufacturer or retailer claims" is itself an attribution, and it is wrong
 * for a claim whose origin was never recorded.
 */
export function certificationHasSource(status?: string | null): boolean {
  return Boolean(status && SOURCED_CERT_STATUSES.has(status));
}

/**
 * The single sentence describing where a product's certification claims came from.
 *
 * Shared because two places on a review print it: the Certifications section
 * near the top of the page, and the "How we assessed this toy" disclosure at the
 * bottom. They disagreed. The top section asserted a flat
 * "Manufacturer-reported. Not independently verified by SafeNest." for every
 * product, while the disclosure read the recorded provenance and said, of the
 * same three claims, that no source was on file. For the 132 reviews whose
 * certifications were written straight into the seed scripts, the top section
 * was the wrong one: nobody recorded that the manufacturer said it.
 *
 * Taking a status per claim rather than a single status is deliberate — one
 * sourced claim among several is still enough to attribute the set, and that is
 * the distinction `certificationHasSource` draws.
 */
export function certificationAttributionSentence(
  statuses: Array<string | null | undefined>
): string {
  return statuses.some((s) => certificationHasSource(s))
    ? "These are manufacturer or retailer claims. SafeNest has not independently verified them."
    : "No source is on file for these claims, so SafeNest cannot say who reported them. They have not been verified.";
}

/**
 * How to describe the result of a recall lookup. The window matters: a recall
 * search only covers the CPSC records it actually searched.
 *
 * `search` is the review's stored recall state (`RECALL_STATE_PROJECTION`):
 * `recallSearchFrom`/`recallSearchTo` record the window the last clean search
 * covered, and reviews stamped before those fields existed read as
 * `[date(recallCheckedAt) - 180 days, date(recallCheckedAt)]`, which is what that
 * search covered. Every date comes from those stored records, never from render
 * time.
 *
 *  - No match: "No matching CPSC recall was located in CPSC records published
 *    from <from> to <to>." The window is narrowed to the most recent run of days
 *    holding no pending match candidate's recall date, so an unresolved lead is
 *    never covered by a "no match" sentence (`claimableSearchWindow`).
 *  - Match on file (`matchFound`: the active flag or an owner-confirmed match):
 *    "A matching CPSC recall was located as of <to>. See the official notice
 *    for instructions.", dated by the recorded window's end.
 *  - No search recorded, or no candidate-free day left: "No recall search has
 *    been recorded for this product yet."
 *
 * `subject` names the product inside the sentence rather than beside it, for
 * contexts that carry no surrounding product heading — chiefly the review page's
 * meta description, where recall lookup is the single best-ranking intent on the
 * site and the snippet has to answer it on its own. Naming the product by
 * parameter rather than by splicing at the call site is deliberate: this sentence
 * is the audited phrasing for the claim, it is rendered in the page body too, and
 * the two must not be able to drift apart.
 *
 * Note what the sentence does and does not say: a search of a stated window found
 * no match. It does not say the product is not recalled, and absence of a match
 * is not evidence of safety.
 */
export function recallSearchStatement(
  search: StoredRecallSearch | null | undefined,
  matchFound: boolean,
  subject?: string | null
): string {
  const noRecord = "No recall search has been recorded for this product yet.";
  // "for the Hape Rainbow Bead Abacus", or nothing at all. A blank or
  // whitespace-only subject must not leave a dangling "for" in the sentence.
  const named = subject?.trim() ? ` for ${subject.trim()}` : "";
  if (matchFound) {
    const recorded = recordedSearchWindow(search);
    return recorded
      ? `A matching CPSC recall was located${named} as of ${recorded.to}. See the official notice for instructions.`
      : noRecord;
  }
  const w = claimableSearchWindow(search);
  return w
    ? `No matching CPSC recall was located${named} in CPSC records published from ${w.from} to ${w.to}.`
    : noRecord;
}

/** The score is an editorial tool, never a certification. */
export const SCORE_DISCLAIMER =
  "SafeNest scores are an editorial research tool, not a safety certification, endorsement, or guarantee. Always follow the manufacturer's age guidance and the official recall notice.";
