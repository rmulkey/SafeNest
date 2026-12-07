import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  filterPages,
  filterReviews,
  normalizeForSearch,
  parseSearchQuery,
  SEARCH_RESULT_LIMIT,
  type SearchableReview,
} from "./filter";
import { staticSearchPages } from "./static-pages";

function makeReview(
  overrides: Partial<SearchableReview> & { _id: string }
): SearchableReview {
  return {
    productName: "Toy",
    slug: { current: overrides._id },
    category: null,
    safetyScore: 90,
    ageRange: { minMonths: 0, maxMonths: 12 },
    mainImage: null,
    ...overrides,
  };
}

const catalog: SearchableReview[] = [
  makeReview({ _id: "1", productName: "Wooden Stacking Blocks", category: "Building" }),
  makeReview({ _id: "2", productName: "Soft Sensory Ball", category: "Sensory" }),
  makeReview({ _id: "3", productName: "Outdoor Climbing Frame", category: "Outdoor" }),
  makeReview({ _id: "4", productName: "Counting Bears", category: "Educational" }),
];

describe("filterReviews", () => {
  it("returns no results for an empty or whitespace query", () => {
    expect(filterReviews(catalog, "")).toEqual([]);
    expect(filterReviews(catalog, "   ")).toEqual([]);
  });

  it("matches on product name, case-insensitively", () => {
    const results = filterReviews(catalog, "BLOCKS");
    expect(results.map((r) => r._id)).toEqual(["1"]);
  });

  it("matches on category, case-insensitively", () => {
    const results = filterReviews(catalog, "sensory");
    expect(results.map((r) => r._id)).toEqual(["2"]);
  });

  it("matches substrings across name and category", () => {
    // "o" appears in several names/categories — all such reviews match.
    const results = filterReviews(catalog, "out");
    expect(results.map((r) => r._id)).toEqual(["3"]);
  });

  it("returns an empty array when nothing matches", () => {
    expect(filterReviews(catalog, "zzzz")).toEqual([]);
  });

  it("tolerates null name/category without throwing", () => {
    const weird = [
      makeReview({ _id: "x", productName: "", category: null }),
      makeReview({ _id: "y", productName: "Real Toy", category: "Building" }),
    ];
    expect(filterReviews(weird, "toy").map((r) => r._id)).toEqual(["y"]);
  });

  it("caps results at the limit and preserves input order", () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      makeReview({ _id: String(i), productName: `Block ${i}` })
    );
    const results = filterReviews(many, "block");
    expect(results).toHaveLength(SEARCH_RESULT_LIMIT);
    expect(results.map((r) => r._id)).toEqual(
      many.slice(0, SEARCH_RESULT_LIMIT).map((r) => r._id)
    );
  });

  // Property: every returned review contains every text word of the query in its
  // normalized name + category, covers the query's age when it names one, and
  // the result count never exceeds the limit.
  it("property: results are sound and bounded by the limit", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            _id: fc.string({ minLength: 1 }),
            productName: fc.string(),
            category: fc.option(fc.string(), { nil: null }),
          }),
          { maxLength: 40 }
        ),
        fc.string({ minLength: 1 }),
        (rows, q) => {
          const reviews = rows.map((r, i) =>
            makeReview({
              _id: `${r._id}-${i}`,
              productName: r.productName,
              category: r.category,
            })
          );
          const results = filterReviews(reviews, q);
          const { textTokens, ageMonths } = parseSearchQuery(q);

          expect(results.length).toBeLessThanOrEqual(SEARCH_RESULT_LIMIT);

          for (const r of results) {
            const haystack = normalizeForSearch(
              `${r.productName ?? ""} ${r.category ?? ""}`
            );
            for (const t of textTokens) {
              expect(haystack.includes(t)).toBe(true);
            }
            if (ageMonths !== null) {
              expect(r.ageRange!.minMonths).toBeLessThanOrEqual(ageMonths);
              expect(r.ageRange!.maxMonths).toBeGreaterThanOrEqual(ageMonths);
            }
          }
        }
      ),
      { numRuns: 200 }
    );
  });
});

describe("multi-word and age queries", () => {
  const toys: SearchableReview[] = [
    makeReview({ _id: "fp", productName: "Fisher-Price Giant Rock-a-Stack", category: "Educational Toys" }),
    makeReview({ _id: "pt", productName: "PicassoTiles 100 Piece Magnetic Building Tiles Set", category: "Building Toys" }),
    makeReview({ _id: "mt", productName: "Magna-Tiles Stardust 15-Piece Set", category: "Building Toys" }),
    makeReview({ _id: "sg", productName: "Sophie la Girafe Teether", category: "Sensory Toys", ageRange: { minMonths: 0, maxMonths: 18 } }),
    makeReview({ _id: "old", productName: "Big Kid Teether", category: "Sensory Toys", ageRange: { minMonths: 24, maxMonths: 36 } }),
  ];

  it("matches words separately, across punctuation", () => {
    expect(filterReviews(toys, "fisher price").map((r) => r._id)).toEqual(["fp"]);
  });

  it("needs every word, not any", () => {
    expect(filterReviews(toys, "magnetic tiles").map((r) => r._id)).toEqual(["pt"]);
  });

  it("reads an age and keeps only toys labelled for it", () => {
    expect(filterReviews(toys, "teether 6 months").map((r) => r._id)).toEqual(["sg"]);
  });
});

describe("filterPages", () => {
  const hrefs = (q: string) => filterPages(staticSearchPages(), q).map((p) => p.href);

  it("finds the age gift guide for a \"3 year old\" query", () => {
    expect(hrefs("3 year old")).toContain("/gift-guides/gifts-for-3-year-olds");
  });

  it("finds a gift guide by its title words", () => {
    expect(hrefs("stocking stuffers")).toContain("/gift-guides/stocking-stuffers-toddlers");
  });

  it("finds the gift-guide hub for holiday words", () => {
    expect(hrefs("christmas")).toContain("/gift-guides");
  });

  it("puts a recall search for the rest of the query first", () => {
    expect(hrefs("lego duplo recall")[0]).toBe("/recalls?q=lego%20duplo");
    expect(hrefs("recall")[0]).toBe("/recalls");
  });
});
