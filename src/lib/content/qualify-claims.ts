/**
 * Render-time qualification of absolute safety claims in legacy content.
 *
 * THE PROBLEM
 * 91 of 132 published reviews contain unqualified absolute statements that were
 * seeded from manufacturer and retailer marketing copy, for example:
 *   "All cups are large diameter (2.5 inches+). No choking hazard. Safe for 6m+."
 * SafeNest performs no physical testing and cannot support "no choking hazard" or
 * "safe for 6m+" as statements of fact. Editing 91 documents by hand would be slow,
 * error-prone, and would silently rewrite the operator's content.
 *
 * THE APPROACH
 * Qualify at render time instead. The stored text is never mutated, so nothing is
 * silently deleted and an editor can still see and revise the original. What the
 * reader sees is attributed and hedged:
 *
 *   - Absolute safety verdicts ("no choking hazard", "safe from birth") are
 *     rewritten to attribute them to the manufacturer's labelling.
 *   - Unverifiable absolutes ("completely safe", "100% safe") are removed, since
 *     no attribution makes them acceptable.
 *   - Property claims ("non-toxic", "BPA-free") are marked manufacturer-reported.
 *   - Measurements are marked as published/manufacturer-reported rather than
 *     measured by SafeNest.
 *
 * Rules are ordered and applied once each. `qualifyClaimText` is pure,
 * deterministic, and IDEMPOTENT: rules that add an attribution prefix use a
 * negative lookbehind so re-running never stacks 'manufacturer-reported
 * manufacturer-reported'. This matters because qualified text can be re-fed
 * through the helper by callers that cache rendered output.
 */
// Relative, not "@/": scripts import this file under plain `node --import tsx`.
import { formatAge } from "./format-age";

export interface QualificationRule {
  /** Matches the absolute phrasing. */
  pattern: RegExp;
  /** Replacement, or null to drop the sentence entirely. */
  replacement: string | null;
  /**
   * Clause-level form of `replacement`, used when the match does NOT begin its
   * sentence.
   *
   * Several patterns match a noun phrase ("no small parts") whose replacement is
   * a full sentence ("No small parts are described in..."). Substituting the
   * sentence form mid-clause spliced one sentence inside another and shipped to
   * production on 10 review pages:
   *
   *   "flush-mounted with no small parts; battery compartment is screw-secured."
   *   -> "flush-mounted with No small parts are described in the published
   *       product information.; battery compartment is screw-secured."
   *
   * Note the capitalised "No" mid-sentence and the ".;". A fragment must
   * therefore be lowercase, carry no terminal punctuation, and read
   * grammatically as a continuation of the preceding clause. Rules whose pattern
   * can only start a sentence may omit this.
   */
  fragment?: string;
  /**
   * Rewrites the capture groups before they are expanded into `replacement` or
   * `fragment`, e.g. turning "18" + "m" into "18 months".
   */
  transform?: (groups: (string | undefined)[]) => (string | undefined)[];
  /** Why this is qualified, for documentation and tests. */
  reason: string;
}

/**
 * An age number and optional unit ("18", "m") as natural text ("18 months").
 * A missing unit means years, which is how "ages 1+" is written on packaging.
 */
function ageGroups([n, unit]: (string | undefined)[]): (string | undefined)[] {
  const value = Number(n);
  if (!Number.isFinite(value)) return [n];
  const months = unit && /^m/i.test(unit) ? value : value * 12;
  return [formatAge(months)];
}

/**
 * Ordered rules. More specific patterns must precede more general ones so a
 * general rule does not consume text a specific rule would have handled better.
 */
export const QUALIFICATION_RULES: QualificationRule[] = [
  // ─── Absolute safety verdicts: attribute to the manufacturer ──────────────
  /*
   * The age tail has to be absorbed whole. The general rule below matches
   * "for ..." lazily up to a word boundary, so it consumed "for 18m" and left
   * "+." on lego-duplo-classic-brick-box, and consumed "for ages" and left
   * " 1+." on mega-bloks-first-builders. Both shipped as
   * "...small-parts testing.+." and "...small-parts testing. 1+." (G-01).
   */
  {
    pattern:
      /\bno choking hazard\s+for\s+(?:ages?\s+)?(\d+(?:\.\d+)?)\s*(m|mo|mos|months?|y|yrs?|years?)?\s*\+?(?:\s*(?:and|or)\s+(?:up|older|over|above|more))?\s*\.?/gi,
    transform: ageGroups,
    replacement:
      "SafeNest did not identify a small-parts concern in the published product information. SafeNest has not physically measured the product or performed small-parts testing. The manufacturer labels this product for ages $1 and older.",
    fragment:
      "no small-parts concern identified in the published product information, and labeled by the manufacturer for ages $1 and older",
    reason:
      "Absorbs the age tail so it cannot strand '+.' or ' 1+.' (G-01, 2026-12-07).",
  },
  {
    pattern: /\bno choking hazard(?:\s+for\s+[\w+\s]+?)?\b\.?/gi,
    replacement:
      "SafeNest did not identify a small-parts concern in the published product information. SafeNest has not physically measured the product or performed small-parts testing.",
    fragment:
      "no small-parts concern identified in the published product information",
    reason:
      "'No choking hazard' is a test conclusion SafeNest cannot make. Reworded as the limit of what public information supports.",
  },
  {
    pattern: /\bsafe from birth\b\.?/gi,
    replacement:
      "The manufacturer labels this product for use from birth.",
    fragment: "labeled by the manufacturer for use from birth",
    reason: "Age suitability is the manufacturer's labelling, not a SafeNest finding.",
  },
  {
    // "Safe from 3 months." and the pro "Safe from 1 year" (G-08).
    pattern:
      /\bsafe from\s+(\d+)\s*(m(?:onths?|os|o)?|y(?:ears?|rs?)?)\b\s*\+?(?:\s*(?:and|or)\s+(?:up|older|over|above|more))?\s*\.?/gi,
    transform: ageGroups,
    replacement: "The manufacturer labels this product for ages $1 and older.",
    fragment: "labeled by the manufacturer for ages $1 and older",
    reason: "Age suitability is the manufacturer's labelling, not a SafeNest finding.",
  },
  /*
   * The unit alternation must run longest-first.
   *
   * This was `m(?:o|os|onths?)?`, and alternation in JavaScript is ordered: for
   * "safe for 6 months and up", `o` matches before `onths` is ever tried, so the
   * rule consumed "safe for 6 mo" and left "nths and up." stranded after the
   * replacement. Three live review pages read "...for ages 6 months and
   * older.nths and up." — munchkin-bath-bobbers,
   * sassy-stacks-of-circles-ring-stacker and
   * sassy-teethe-and-twirl-sensation-station.
   *
   * The trailing "and up" has to be absorbed too. Fixing only the alternation
   * would have left "...for ages 6 months and older. and up.", because the
   * replacement already supplies "and older" and the source's own "and up" is
   * then redundant rather than stranded.
   */
  {
    pattern:
      /\bsafe for\s+(\d+)\s*m(?:onths?|os|o)?\s*\+?(?:\s*(?:and|or)\s+(?:up|older|above|over|more))?\s*\.?/gi,
    replacement:
      "The manufacturer labels this product for ages $1 months and older.",
    fragment: "labeled by the manufacturer for ages $1 months and older",
    reason: "Attributes age guidance to the manufacturer rather than asserting safety.",
  },
  {
    pattern:
      /\bsafe for\s+(\d+)\s*(?:years?|yrs?)\s*\+?(?:\s*(?:and|or)\s+(?:up|older|above|over|more))?\s*\.?/gi,
    replacement:
      "The manufacturer labels this product for ages $1 years and older.",
    fragment: "labeled by the manufacturer for ages $1 years and older",
    reason: "Attributes age guidance to the manufacturer rather than asserting safety.",
  },
  // ─── Unsupportable absolutes: remove, since no attribution rescues them ────
  {
    pattern: /\b(?:completely|totally|100%|entirely)\s+safe\b\.?/gi,
    replacement: null,
    reason: "No evidence can support an absolute safety guarantee.",
  },
  {
    pattern: /\b(?:guaranteed|proven|confirmed|certified)\s+safe\b\.?/gi,
    replacement: null,
    reason: "SafeNest does not certify, guarantee, or prove safety.",
  },
  {
    pattern: /\bpasses the small[\s-]*parts test\b\.?/gi,
    replacement:
      "Published dimensions suggest the parts are larger than the small-parts cylinder. SafeNest has not verified this by testing.",
    fragment:
      "published dimensions that suggest the parts are larger than the small-parts cylinder, which SafeNest has not verified by testing",
    reason: "SafeNest runs no small-parts test, so it cannot report a pass.",
  },
  // ─── Dimensions: attribute, never present as independently measured ───────
  {
    pattern: /\ball\s+(\w+)\s+are\s+large diameter\s*\(([\d.]+)\s*inches\+?\)/gi,
    replacement:
      "The manufacturer or retailer reports dimensions of approximately $2 inches or larger.",
    fragment:
      "manufacturer- or retailer-reported dimensions of approximately $2 inches or larger",
    reason:
      "Dimensions come from published product information, not from SafeNest measuring the product.",
  },
  {
    pattern: /\ball\s+(\w+)\s+are\s+([\d.]+)\+?\s*inches(?:\s+(?:in\s+)?diameter)?/gi,
    replacement:
      "The manufacturer or retailer reports dimensions of approximately $2 inches or larger.",
    fragment:
      "manufacturer- or retailer-reported dimensions of approximately $2 inches or larger",
    reason:
      "Dimensions come from published product information, not from SafeNest measuring the product.",
  },
  // ─── Property claims: mark as manufacturer-reported ───────────────────────
  {
    pattern: /(?<!manufacturer-reported\s)\b(non-?toxic)\b/gi,
    // Lowercased so a pro that starts "Non-toxic finishes" does not read
    // "Manufacturer-reported Non-toxic finishes".
    transform: ([w]) => [w?.toLowerCase()],
    replacement: "manufacturer-reported $1",
    reason:
      "Toxicity is a laboratory determination. SafeNest holds no test reports, so the claim is attributed.",
  },
  {
    pattern: /(?<!manufacturer-reported\s)\b(BPA-free|phthalate-free|lead-free|PVC-free|formaldehyde-free)\b/gi,
    replacement: "manufacturer-reported $1",
    reason: "Material composition claims are attributed, not verified.",
  },
  {
    // The lookahead covers both output forms ("are described" from `replacement`
    // and "described" from `fragment`) so re-running is a no-op.
    pattern: /\bno small parts\b(?!\s+(?:are\s+)?described)/gi,
    replacement:
      "No small parts are described in the published product information.",
    fragment: "no small parts described in the published product information",
    reason:
      "Restated as the limit of what the public information shows rather than an inspection finding.",
  },
];

/** Collapse whitespace and repair punctuation left behind by removals. */
function tidy(text: string): string {
  return text
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([.,;])/g, "$1")
    .replace(/([.;])\s*\1+/g, "$1")
    .replace(/\.\s*\./g, ".")
    // A full stop immediately followed by another mark ("...information.;")
    // means a sentence landed mid-clause. Keep the weaker mark, which is the one
    // the original author wrote. Position-aware substitution should prevent this;
    // this is the backstop that keeps the artifact off the page if it does not.
    .replace(/\.\s*([;,])/g, "$1")
    .replace(/^[\s.;,]+/, "")
    .trim();
}

/**
 * Expand `$1`..`$9` in a replacement template from a match's capture groups.
 *
 * Needed because position-aware substitution uses a replacer function, and
 * functions receive no automatic `$n` expansion the way string replacements do.
 */
function expandTemplate(
  template: string,
  groups: readonly (string | undefined)[]
): string {
  return template.replace(/\$(\d)/g, (_m, digit: string) => {
    return groups[Number(digit) - 1] ?? "";
  });
}

/**
 * Apply one rule, choosing the sentence or clause form per match.
 *
 * A match is "mid-clause" when any letter or digit precedes it in the sentence.
 * Leading punctuation and quotes do not count, so `"No small parts."` still takes
 * the sentence form.
 */
function applyRule(sentence: string, rule: QualificationRule): string {
  return sentence.replace(rule.pattern, (_match: string, ...rest: unknown[]) => {
    const whole = rest[rest.length - 1] as string;
    const offset = rest[rest.length - 2] as number;
    const groups = rest.slice(0, rest.length - 2) as (string | undefined)[];
    const midClause = /[A-Za-z0-9]/.test(whole.slice(0, offset));
    const template =
      midClause && rule.fragment ? rule.fragment : (rule.replacement as string);
    return expandTemplate(template, rule.transform ? rule.transform(groups) : groups);
  });
}

export interface QualifyResult {
  text: string;
  /** True when any rule fired. */
  changed: boolean;
  /** Reasons for every rule that fired, for auditing. */
  appliedReasons: string[];
}

/**
 * Qualify absolute claims in a single piece of legacy text.
 *
 * Deterministic and non-destructive: the input is never mutated, and unmatched
 * text passes through unchanged.
 */
/**
 * Split text into sentences, keeping their terminal punctuation.
 *
 * Rules are applied per sentence rather than across the whole string. Operating
 * on the whole string produced run-on output in production: replacing
 * "No choking hazard." consumed its full stop, so the following sentence was
 * glued on ("...has not performed physical small-parts testing the manufacturer
 * labels this product for ages 6 months and older"). Sentence boundaries are
 * therefore preserved explicitly.
 */
function splitSentences(text: string): string[] {
  // Split only where terminal punctuation is followed by whitespace and the
  // start of a new sentence. A naive /[^.!?]+/ split broke decimals: "2.5
  // inches" became "2." + "5 inches", silently destroying the measurement.
  return text
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/** Ensure a fragment reads as a sentence: capitalised, single terminal stop. */
function asSentence(fragment: string): string {
  let out = tidy(fragment);
  if (!out) return "";
  out = out.charAt(0).toUpperCase() + out.slice(1);
  if (!/[.!?]$/.test(out)) out += ".";
  return out;
}

export function qualifyClaimText(input: string | null | undefined): QualifyResult {
  if (typeof input !== "string" || !input.trim()) {
    return { text: input ?? "", changed: false, appliedReasons: [] };
  }

  const reasons: string[] = [];
  const outSentences: string[] = [];

  for (const sentence of splitSentences(input)) {
    let current = sentence;
    let dropped = false;

    for (const rule of QUALIFICATION_RULES) {
      // Reset lastIndex: module-level global regexes are reused across calls.
      rule.pattern.lastIndex = 0;
      if (!rule.pattern.test(current)) continue;
      rule.pattern.lastIndex = 0;

      if (rule.replacement === null) {
        // Removing the claim empties the sentence unless other content remains.
        const remainder = tidy(current.replace(rule.pattern, " "));
        reasons.push(rule.reason);
        if (!/[a-z0-9]/i.test(remainder)) {
          dropped = true;
          break;
        }
        current = remainder;
        continue;
      }

      current = applyRule(current, rule);
      reasons.push(rule.reason);
    }

    if (dropped) continue;
    // Replacements may themselves contain multiple sentences; normalise each.
    for (const piece of splitSentences(current)) {
      const s = asSentence(piece);
      if (s) outSentences.push(s);
    }
  }

  if (reasons.length === 0) {
    return { text: input, changed: false, appliedReasons: [] };
  }

  // De-duplicate identical consecutive sentences produced by overlapping rules.
  const deduped = outSentences.filter((s, i) => i === 0 || s !== outSentences[i - 1]);

  return {
    text: deduped.join(" ").trim(),
    changed: true,
    appliedReasons: [...new Set(reasons)],
  };
}

/**
 * Convenience for arrays such as `materials`, `pros`, and `cons`.
 *
 * List items are usually written without a full stop ("Non-toxic finishes").
 * Qualification closes every sentence with one, so for an item whose source has
 * no terminal mark the final full stop is removed again, and the list keeps the
 * style it was written in.
 */
export function qualifyClaimList(
  items: readonly string[] | null | undefined
): string[] {
  if (!Array.isArray(items)) return [];
  return items
    .map((i) => {
      const out = qualifyClaimText(i).text;
      return typeof i === "string" && !/[.!?]\s*$/.test(i) ? out.replace(/\.$/, "") : out;
    })
    .filter(Boolean);
}

/**
 * Standing note shown wherever legacy assessment text is displayed, so the reader
 * knows the wording is constrained by what public information supports.
 */
export const QUALIFIED_CLAIM_NOTE =
  "Wording reflects publicly available product information. SafeNest has not physically measured or tested this product.";
