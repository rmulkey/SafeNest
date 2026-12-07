import { describe, it, expect } from "vitest";
import {
  CHRISTMAS_LISTS,
  FEATURED_IN_CAP,
  christmasListsByAge,
  christmasListsForGiftGuide,
  christmasListsInSeason,
  selectFeaturedIn,
  shortListLabel,
  type StoredList,
} from "./christmas-lists";

/**
 * The Christmas-list links leave the HTML when CHRISTMAS_GIFT_SEASON closes,
 * and the "Featured in" line is capped and ordered. Neither can be checked on
 * live pages out of season, so it is checked here. Dates are midday UTC so the
 * runner's timezone cannot move them across a day boundary.
 */
const IN = new Date("2026-12-25T12:00:00Z");
const OUT = new Date("2026-12-26T12:00:00Z");

const stored: StoredList[] = CHRISTMAS_LISTS.map((l) => ({
  slug: l.slug,
  title: `Top 7 Christmas Gifts for ${l.ageYears}-Year-Old ${l.audience === "boys" ? "Boys" : "Girls"} (2026)`,
  pickCount: 7,
}));

describe("season gate", () => {
  it("opens on 11-01 and closes after 12-25", () => {
    expect(christmasListsInSeason(new Date("2026-10-31T12:00:00Z"))).toBe(false);
    expect(christmasListsInSeason(new Date("2026-11-01T12:00:00Z"))).toBe(true);
    expect(christmasListsInSeason(IN)).toBe(true);
    expect(christmasListsInSeason(OUT)).toBe(false);
  });

  it("drops every list link out of season", () => {
    expect(christmasListsForGiftGuide("gifts-for-3-year-olds", stored, OUT)).toEqual([]);
    expect(christmasListsByAge(stored, OUT)).toEqual([]);
  });
});

describe("christmasListsForGiftGuide", () => {
  it("maps ages 4 and 5 to the 4-to-6 guide, in registry order", () => {
    const lists = christmasListsForGiftGuide("gifts-for-4-to-6-year-olds", stored, IN);
    expect(lists.map((l) => [l.ageYears, l.audience])).toEqual([
      [4, "boys"],
      [4, "girls"],
      [5, "boys"],
      [5, "girls"],
    ]);
  });

  it("returns the two lists for one age with their stored titles", () => {
    const lists = christmasListsForGiftGuide("gifts-for-3-year-olds", stored, IN);
    expect(lists.map((l) => l.title)).toEqual([
      "Top 7 Christmas Gifts for 3-Year-Old Boys (2026)",
      "Top 7 Christmas Gifts for 3-Year-Old Girls (2026)",
    ]);
  });

  it("skips lists that are not stored", () => {
    const partial = stored.filter((s) => s.slug !== "christmas-gifts-for-2-year-old-girls");
    expect(christmasListsForGiftGuide("gifts-for-2-year-olds", partial, IN).map((l) => l.slug)).toEqual([
      "christmas-gifts-for-2-year-old-boys",
    ]);
    expect(christmasListsForGiftGuide("baby-shower-gifts", stored, IN)).toEqual([]);
  });
});

describe("christmasListsByAge", () => {
  it("groups by age, youngest first, with each group's gift guide", () => {
    const groups = christmasListsByAge(stored, IN);
    expect(groups.map((g) => [g.ageYears, g.giftGuideSlug, g.lists.length])).toEqual([
      [2, "gifts-for-2-year-olds", 2],
      [3, "gifts-for-3-year-olds", 2],
      [4, "gifts-for-4-to-6-year-olds", 2],
      [5, "gifts-for-4-to-6-year-olds", 2],
    ]);
  });
});

describe("shortListLabel", () => {
  it("takes the age and audience from the stored title", () => {
    expect(shortListLabel("Top 7 Christmas Gifts for 3-Year-Old Boys (2026)")).toBe("3-Year-Old Boys");
  });

  it("falls back to the whole title when it does not match", () => {
    expect(shortListLabel("Christmas gifts for toddlers")).toBe("Christmas gifts for toddlers");
  });
});

describe("selectFeaturedIn", () => {
  const christmasLists = [{ slug: "christmas-gifts-for-3-year-old-boys", title: stored[2].title }];
  const buyingGuides = [
    { slug: "best-toys-6-12-months", title: "Best Toys for 6 to 12 Months" },
    { slug: "best-bath-water-toys", title: "Best Bath and Water Toys" },
    { slug: "best-outdoor-water-toys-toddlers", title: "Best Outdoor Water Toys for Toddlers" },
  ];
  const giftGuides = [
    { slug: "gifts-for-2-year-olds", title: "Best Gifts for 2-Year-Olds" },
    { slug: "gifts-for-3-year-olds", title: "Best Gifts for 3-Year-Olds" },
  ];

  it("leads with the list in season, then guides by title, capped at four", () => {
    const out = selectFeaturedIn({ christmasLists, buyingGuides, giftGuides }, IN);
    expect(out).toHaveLength(FEATURED_IN_CAP);
    expect(out.map((l) => l.href)).toEqual([
      "/blog/christmas-gifts-for-3-year-old-boys",
      "/guides/best-bath-water-toys",
      "/guides/best-outdoor-water-toys-toddlers",
      "/guides/best-toys-6-12-months",
    ]);
    expect(out[0]).toEqual({ kind: "christmas-list", title: stored[2].title, href: out[0].href });
  });

  it("drops the list out of season and lets a gift guide in", () => {
    const out = selectFeaturedIn({ christmasLists, buyingGuides, giftGuides }, OUT);
    expect(out.map((l) => l.kind)).toEqual(["buying-guide", "buying-guide", "buying-guide", "gift-guide"]);
    expect(out[3].href).toBe("/gift-guides/gifts-for-2-year-olds");
  });

  it("drops duplicate hrefs and non-list blog posts", () => {
    const out = selectFeaturedIn(
      {
        christmasLists: [...christmasLists, { slug: "top-7-toys-safe-fourth-of-july", title: "Fourth of July" }],
        buyingGuides: [buyingGuides[1], buyingGuides[1]],
        giftGuides: [giftGuides[0], giftGuides[0]],
      },
      IN
    );
    expect(out.map((l) => l.href)).toEqual([
      "/blog/christmas-gifts-for-3-year-old-boys",
      "/guides/best-bath-water-toys",
      "/gift-guides/gifts-for-2-year-olds",
    ]);
  });

  it("is empty when the review is on nothing", () => {
    expect(selectFeaturedIn({ christmasLists: [], buyingGuides: null, giftGuides: undefined }, IN)).toEqual([]);
  });
});
