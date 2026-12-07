/**
 * The meta description for a review page.
 *
 * WHY THIS EXISTS AS A MODULE
 * Search Console shows the best-ranking real human intent on this site is recall
 * lookup, and the snippet never answered it. Over the 16-month window,
 * recall-intent queries drew 55 impressions and 0 clicks. Examples of queries
 * that rank and earn nothing:
 *
 *   "fisher price rock a stack recall"        -> /reviews/fisher-price-sensory-rock-a-stack
 *   "melissa and doug stacking train recall"  -> /reviews/melissa-and-doug-wooden-jumbo-stacking-train
 *   "manhattan toy skwish recall"             -> /reviews/manhattan-toy-skwish-rattle
 *   "is it on recall?" / "has it been recalled" / "is this recalled"
 *
 * Every review page already carries the answer in its body. The description did
 * not: it was `Is X safe? We score it 94/100 on materials, choking risk, recalls,
 * and certifications. Ages 6-36 months.` — which names "recalls" as a scoring
 * category and then withholds the result, on all 166 pages, in 67 characters of
 * identical phrasing. Answering the question in the snippet is the whole point of
 * this module.
 *
 * WHAT IT MAY AND MAY NOT SAY
 * The recall sentence is NOT written here. It comes from
 * `recallSearchStatement`, the audited phrasing the page body renders, so the
 * snippet and the page cannot contradict each other. That sentence says a search
 * ran on a date and found no match. It does not say the product is not recalled,
 * is safe, is certified, or was tested — SafeNest does no physical or laboratory
 * testing and certifies nothing, and absence of a match is not evidence of
 * safety. Reusing the sentence is what keeps that distinction intact here.
 *
 * HOW THE BUDGET IS SPENT
 * Google truncates around 160 characters and `scripts/audit-onpage.mjs` enforces
 * 70-160, but product names here run from 18 to 78 characters, so a fixed
 * template either overflows on the long names or wastes the budget on the short
 * ones. Clauses are therefore appended in priority order and only while they fit,
 * which also stops every page from sharing one shape:
 *
 *   1. The recall answer. Always present, always first.
 *   2. Age guidance. Second because the title does not carry it.
 *   3. The safety score, long form then short form. Last because the title
 *      already shows it, so it is the clause that can afford to be dropped.
 *
 * `scripts/audit-review-descriptions.mjs` measures the result against the live
 * site: length distribution, how much text is shared across pages, and that no
 * description claims more than the evidence supports.
 */
import {
  REVIEW_METHOD_LABEL_TITLE,
  recallSearchStatement,
} from "@/lib/content/evidence";
import { formatAgeRange } from "@/lib/content/format-age";
import type { StoredRecallSearch } from "@/lib/recalls/search-window";

/**
 * Snippet budget. Google truncates display around here and
 * `scripts/audit-onpage.mjs` fails a description over it.
 */
export const DESCRIPTION_MAX_CHARS = 160;

export interface ReviewDescriptionInput {
  productName: string;
  safetyScore?: number | null;
  ageRange?: { minMonths: number; maxMonths: number } | null;
  /** A matching recall is on file: the active flag or an owner-confirmed match. */
  hasActiveRecall?: boolean | null;
  /**
   * The review's stored recall search (RECALL_STATE_PROJECTION), the same
   * record the page body's recall sentence reads.
   */
  recallSearch?: StoredRecallSearch | null;
}

/** Character count, counting astral characters once, as audit-onpage.mjs does. */
function charCount(text: string): number {
  return [...text].length;
}

/**
 * The recall answer the description opens with.
 *
 * A product with a matching recall on file leads with the recall in full,
 * including the instruction to read the official notice; any other product leads
 * with the searched window. The product is named inside the sentence only when
 * the whole sentence still fits the budget: with a long product name the part
 * that would get truncated away is the instruction or the window's end date, and
 * dropping the product name instead is the safer loss. The title names the
 * product either way.
 */
function recallLead(input: ReviewDescriptionInput): string {
  const search = input.recallSearch ?? null;
  const matchFound = Boolean(input.hasActiveRecall);
  const named = recallSearchStatement(search, matchFound, input.productName);
  return charCount(named) <= DESCRIPTION_MAX_CHARS
    ? named
    : recallSearchStatement(search, matchFound);
}

/**
 * Build the review page's meta description.
 *
 * Every clause is a real recorded field. Nothing is inferred, and a field that is
 * missing drops its clause rather than being filled with a plausible value.
 */
export function buildReviewDescription(input: ReviewDescriptionInput): string {
  /*
   * Ordered clause groups. Within a group the variants are tried longest first
   * and the first one that fits is used, so a long product name costs detail
   * rather than overflowing the snippet.
   */
  const groups: string[][] = [];

  const ageLabel = input.ageRange
    ? formatAgeRange(input.ageRange.minMonths, input.ageRange.maxMonths)
    : null;
  if (ageLabel) {
    groups.push([`Ages ${ageLabel}.`]);
  }

  const score = input.safetyScore;
  if (typeof score === "number" && Number.isFinite(score)) {
    const rounded = Math.round(score);
    groups.push([
      `${REVIEW_METHOD_LABEL_TITLE} safety score ${rounded}/100.`,
      `Safety score ${rounded}/100.`,
    ]);
  }

  let description = recallLead(input);
  for (const variants of groups) {
    const fits = variants.find(
      (variant) =>
        charCount(description) + 1 + charCount(variant) <=
        DESCRIPTION_MAX_CHARS
    );
    if (fits) description = `${description} ${fits}`;
  }
  return description;
}
