import { GIFT_GUIDES, ageWindowFit, type GiftGuide } from "./gift-guides";
import { isInSeason, type SeasonalWindow } from "@/lib/content/seasonal";

/**
 * Where the gift guides are linked from, and in what order.
 *
 * Pure: no fetches, so any page can call it. Kept out of gift-guides.ts because
 * the Christmas gift-list tooling iterates GIFT_GUIDES and its selection code,
 * and nothing here should change what that tooling sees.
 */

/**
 * The Christmas shopping window. Same dates wf_e9851f4a5b1c7446 gives its
 * Christmas gift lists in scripts/set-seasonal-windows.mjs, so the home page
 * strip and those lists open and close together.
 */
export const CHRISTMAS_GIFT_SEASON: SeasonalWindow = {
  startMonthDay: "11-01",
  endMonthDay: "12-25",
};

/** The guides a holiday shopper is most likely after, in the order shown. */
export const HOLIDAY_GIFT_GUIDE_SLUGS = [
  "stocking-stuffers-toddlers",
  "gifts-for-2-year-olds",
  "gifts-for-3-year-olds",
  "gifts-for-4-to-6-year-olds",
  "gifts-for-school-age-kids",
] as const;

function byAge(a: GiftGuide, b: GiftGuide): number {
  return a.minMonths - b.minMonths || a.maxMonths - b.maxMonths;
}

/** The holiday guides, in HOLIDAY_GIFT_GUIDE_SLUGS order. */
export function holidayGiftGuides(): GiftGuide[] {
  return HOLIDAY_GIFT_GUIDE_SLUGS.map((slug) =>
    GIFT_GUIDES.find((g) => g.slug === slug)
  ).filter((g): g is GiftGuide => g !== undefined);
}

/**
 * All guides in display order. Out of season they run youngest first. In the
 * Christmas window the holiday guides lead, so the hub does not open on baby
 * shower gifts in December.
 */
export function giftGuidesInDisplayOrder(now: Date = new Date()): GiftGuide[] {
  const all = [...GIFT_GUIDES].sort(byAge);
  if (!isInSeason(CHRISTMAS_GIFT_SEASON, now)) return all;
  const holiday = holidayGiftGuides();
  const lead = new Set(holiday.map((g) => g.slug));
  return [...holiday, ...all.filter((g) => !lead.has(g.slug))];
}

/**
 * The guide whose window best fits an age range, by the same ageWindowFit the
 * guides use to pick their toys. A single age (min equal to max) is treated as
 * a one-month range. Ties go to GIFT_GUIDES order. Null when nothing overlaps.
 */
export function giftGuideForAgeRange(range: {
  minMonths: number;
  maxMonths: number;
}): GiftGuide | null {
  const ageRange =
    range.maxMonths > range.minMonths
      ? range
      : { minMonths: range.minMonths, maxMonths: range.minMonths + 1 };
  let best: GiftGuide | null = null;
  let bestFit = 0;
  for (const guide of GIFT_GUIDES) {
    const fit = ageWindowFit(guide, ageRange);
    if (fit > bestFit) {
      best = guide;
      bestFit = fit;
    }
  }
  return best;
}
