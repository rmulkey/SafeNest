/**
 * Pure, framework-free search filtering for the global toy-review search.
 *
 * Kept separate from the route handler so the matching logic can be unit-tested
 * in isolation and reused on both server and client without pulling in Next.js
 * or Sanity dependencies. The fixed list of pages to search lives in
 * ./static-pages.ts for that reason: it reads the gift guide and age-page data.
 */

export interface SanityImageRef {
  asset?: { _ref?: string };
  alt?: string;
}

export interface SearchableReview {
  _id: string;
  productName: string;
  slug: { current: string };
  category: string | null;
  safetyScore: number | null;
  ageRange?: { minMonths: number; maxMonths: number } | null;
  mainImage?: SanityImageRef | null;
}

/** Maximum number of results returned to the client. */
export const SEARCH_RESULT_LIMIT = 8;

/** Maximum number of guide and article results returned to the client. */
export const PAGE_RESULT_LIMIT = 6;

/** A non-review page the search can return: gift guides, age lists, guides, posts. */
export interface SearchablePage {
  href: string;
  title: string;
  kind:
    | "Recalls"
    | "Gift guides"
    | "Gift guide"
    | "Best toys by age"
    | "Buying guide"
    | "Article";
  /** Extra words the page should be found by, beyond its title. */
  keywords?: string;
}

/** Words that carry no meaning in a toy search ("best toys for a 2 year old"). */
const STOP_WORDS = new Set([
  "a", "an", "the", "for", "of", "and", "to", "my", "best", "toy", "toys",
]);
const MONTH_UNITS = new Set(["m", "mo", "mos", "month", "months"]);
const YEAR_UNITS = new Set(["y", "yr", "yrs", "year", "years"]);

/**
 * Lowercase, with every run of characters other than a-z and 0-9 collapsed to
 * one space. "Fisher-Price" and "fisher price" both become "fisher price".
 */
export function normalizeForSearch(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

export interface ParsedSearchQuery {
  /** Normalized words, stop words removed (all words kept if that leaves none). */
  tokens: string[];
  /** `tokens` without the age phrase and without recall words. */
  textTokens: string[];
  /** Age asked about, from the first "<n> months" / "<n> year old" phrase. */
  ageMonths: number | null;
  /** Null unless a word starts with "recall"; then the other tokens, joined. */
  recallRest: string | null;
}

/**
 * Split a query into the words to match, an age, and a recall intent.
 *
 * The old search took the whole query as one substring of the toy name, so
 * "fisher price" missed "Fisher-Price ...", and "3 year old" or "recall"
 * matched nothing at all.
 */
export function parseSearchQuery(query: string): ParsedSearchQuery {
  const words = normalizeForSearch(query).split(" ").filter(Boolean);
  const meaningful = words.filter((w) => !STOP_WORDS.has(w));
  const tokens = meaningful.length > 0 ? meaningful : words;

  let ageMonths: number | null = null;
  const ageWords = new Set<number>();
  for (let i = 0; i < tokens.length - 1; i++) {
    if (!/^\d+$/.test(tokens[i])) continue;
    const unit = tokens[i + 1];
    const n = Number(tokens[i]);
    if (MONTH_UNITS.has(unit)) ageMonths = n;
    else if (YEAR_UNITS.has(unit)) ageMonths = n * 12;
    else continue;
    ageWords.add(i).add(i + 1);
    if (tokens[i + 2] === "old" || tokens[i + 2] === "olds") ageWords.add(i + 2);
    break;
  }

  const isRecall = (t: string) => t.startsWith("recall");
  const textTokens = tokens.filter((t, i) => !ageWords.has(i) && !isRecall(t));
  const recallRest = tokens.some(isRecall)
    ? tokens.filter((t) => !isRecall(t)).join(" ")
    : null;
  return { tokens, textTokens, ageMonths, recallRest };
}

/**
 * Filter reviews by product name, category and age.
 *
 * - A review matches when every text word of the query appears in its
 *   normalized name + category, and, when the query names an age, its labelled
 *   age range includes that age.
 * - A query with no text words and no age returns no results (the UI shows its
 *   initial suggestions instead of the full catalog).
 * - Results preserve the input order (callers pass them pre-sorted by score)
 *   and are capped at `limit` (default {@link SEARCH_RESULT_LIMIT}).
 */
export function filterReviews(
  reviews: readonly SearchableReview[],
  query: string,
  limit: number = SEARCH_RESULT_LIMIT
): SearchableReview[] {
  const { textTokens, ageMonths } = parseSearchQuery(query);
  if (textTokens.length === 0 && ageMonths === null) return [];

  const matches: SearchableReview[] = [];
  for (const review of reviews) {
    if (ageMonths !== null) {
      const range = review.ageRange;
      if (!range || range.minMonths > ageMonths || range.maxMonths < ageMonths) {
        continue;
      }
    }
    const haystack = normalizeForSearch(
      `${review.productName ?? ""} ${review.category ?? ""}`
    );
    if (textTokens.every((t) => haystack.includes(t))) {
      matches.push(review);
      if (matches.length >= limit) break;
    }
  }
  return matches;
}

const PAGE_KIND_ORDER: SearchablePage["kind"][] = [
  "Recalls",
  "Gift guides",
  "Gift guide",
  "Best toys by age",
  "Buying guide",
  "Article",
];

/**
 * Filter guide, list and article pages by title and keywords.
 *
 * A page matches when every query word appears in its normalized title +
 * keywords. A query mentioning a recall gets a recall-search shortcut first;
 * after that, pages are grouped by kind in PAGE_KIND_ORDER, keeping input order
 * within a kind, de-duplicated by href and capped at `limit`.
 */
export function filterPages(
  pages: readonly SearchablePage[],
  query: string,
  limit: number = PAGE_RESULT_LIMIT
): SearchablePage[] {
  const { tokens, recallRest } = parseSearchQuery(query);
  const needles =
    recallRest === null ? tokens : tokens.filter((t) => !t.startsWith("recall"));

  const out: SearchablePage[] = [];
  if (recallRest !== null) {
    out.push(
      recallRest === ""
        ? { kind: "Recalls", title: "Toy recalls from the CPSC", href: "/recalls" }
        : {
            kind: "Recalls",
            title: `Search CPSC recalls for "${recallRest}"`,
            href: `/recalls?q=${encodeURIComponent(recallRest)}`,
          }
    );
  }
  if (needles.length > 0) {
    const matched = pages.filter((page) => {
      const haystack = normalizeForSearch(`${page.title} ${page.keywords ?? ""}`);
      return needles.every((t) => haystack.includes(t));
    });
    for (const kind of PAGE_KIND_ORDER) {
      out.push(...matched.filter((page) => page.kind === kind));
    }
  }

  const seen = new Set<string>();
  const unique: SearchablePage[] = [];
  for (const page of out) {
    if (seen.has(page.href)) continue;
    seen.add(page.href);
    unique.push(page);
  }
  return unique.slice(0, limit);
}
