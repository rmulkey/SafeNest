import { isInSeason } from "@/lib/content/seasonal";
import { CHRISTMAS_GIFT_SEASON } from "./gift-guide-links";

/**
 * The eight Christmas gift lists, and where the rest of the site links them.
 *
 * Pure: no fetches. Titles always come from the stored posts (`StoredList`),
 * so nothing here retypes a title or invents link text. The registry mirrors
 * scripts/lib/christmas-gift-lists.mjs `CHRISTMAS_LISTS` (same order, slugs,
 * ages and gift guides); scripts/verify-christmas-surfacing.mjs fails if the two
 * drift.
 *
 * Every Christmas-list link outside the lists themselves is gated on
 * CHRISTMAS_GIFT_SEASON, so it leaves the HTML when the window closes rather
 * than being hidden.
 */

export const CHRISTMAS_LISTS_YEAR = 2026;

export interface ChristmasList {
  slug: string;
  ageYears: number;
  audience: "boys" | "girls";
  /** The gift guide for the same age, under /gift-guides/{slug}. */
  giftGuideSlug: string;
}

const AGE_GUIDE: Record<number, string> = {
  2: "gifts-for-2-year-olds",
  3: "gifts-for-3-year-olds",
  4: "gifts-for-4-to-6-year-olds",
  5: "gifts-for-4-to-6-year-olds",
};

/** Priority order, as in scripts/lib/christmas-gift-lists.mjs. */
export const CHRISTMAS_LISTS: readonly ChristmasList[] = [2, 3, 4, 5].flatMap((ageYears) =>
  (["boys", "girls"] as const).map((audience) => ({
    slug: `christmas-gifts-for-${ageYears}-year-old-${audience}`,
    ageYears,
    audience,
    giftGuideSlug: AGE_GUIDE[ageYears],
  }))
);

export const CHRISTMAS_LIST_SLUGS: string[] = CHRISTMAS_LISTS.map((l) => l.slug);

/** A list as stored in Sanity: its title, and optionally how many picks it holds. */
export interface StoredList {
  slug: string;
  title: string;
  pickCount?: number;
}

export interface ChristmasListLink extends ChristmasList {
  title: string;
  pickCount?: number;
}

export function christmasListsInSeason(now: Date = new Date()): boolean {
  return isInSeason(CHRISTMAS_GIFT_SEASON, now);
}

/** Registry entries that are stored, in registry order, with their stored title. */
function storedInOrder(
  lists: readonly ChristmasList[],
  stored: readonly StoredList[]
): ChristmasListLink[] {
  const bySlug = new Map(stored.map((s) => [s.slug, s]));
  const out: ChristmasListLink[] = [];
  for (const list of lists) {
    const s = bySlug.get(list.slug);
    if (!s || typeof s.title !== "string" || !s.title) continue;
    out.push({ ...list, title: s.title, pickCount: s.pickCount });
  }
  return out;
}

/** The lists for one gift guide's age, in registry order. Empty out of season. */
export function christmasListsForGiftGuide(
  giftGuideSlug: string,
  stored: readonly StoredList[],
  now: Date = new Date()
): ChristmasListLink[] {
  if (!christmasListsInSeason(now)) return [];
  return storedInOrder(
    CHRISTMAS_LISTS.filter((l) => l.giftGuideSlug === giftGuideSlug),
    stored
  );
}

export interface ChristmasListAgeGroup {
  ageYears: number;
  giftGuideSlug: string;
  lists: ChristmasListLink[];
}

/** The stored lists grouped by age, youngest first. Empty out of season. */
export function christmasListsByAge(
  stored: readonly StoredList[],
  now: Date = new Date()
): ChristmasListAgeGroup[] {
  if (!christmasListsInSeason(now)) return [];
  const groups: ChristmasListAgeGroup[] = [];
  for (const list of storedInOrder(CHRISTMAS_LISTS, stored)) {
    const last = groups[groups.length - 1];
    if (last && last.ageYears === list.ageYears) last.lists.push(list);
    else groups.push({ ageYears: list.ageYears, giftGuideSlug: list.giftGuideSlug, lists: [list] });
  }
  return groups;
}

/**
 * The "3-Year-Old Boys" part of a stored title, for chips and the home strip
 * where the full title does not fit. Falls back to the whole title, so the text
 * is always the stored title or a substring of it.
 */
export function shortListLabel(title: string): string {
  return title.match(/\d+-Year-Old (?:Boys|Girls)/)?.[0] ?? title;
}

/** Most links in a review's "Featured in" line. */
export const FEATURED_IN_CAP = 4;

export type FeaturedInKind = "christmas-list" | "buying-guide" | "gift-guide";

export interface FeaturedInLink {
  kind: FeaturedInKind;
  title: string;
  href: string;
}

interface TitledSlug {
  slug: string;
  title: string;
}

/**
 * The pages a review appears on, for its "Featured in" line.
 *
 * Order: the Christmas list (in season only), then buying guides by title, then
 * gift guides in the order given (callers pass GIFT_GUIDES order). Duplicate
 * hrefs are dropped and the result is capped at FEATURED_IN_CAP, so gift guides
 * are the first thing cut.
 */
export function selectFeaturedIn(
  sources: {
    christmasLists?: readonly TitledSlug[] | null;
    buyingGuides?: readonly TitledSlug[] | null;
    giftGuides?: readonly TitledSlug[] | null;
  },
  now: Date = new Date()
): FeaturedInLink[] {
  const valid = (x: TitledSlug | null | undefined): x is TitledSlug =>
    !!x && typeof x.slug === "string" && !!x.slug && typeof x.title === "string" && !!x.title;

  const lists = christmasListsInSeason(now)
    ? storedInOrder(CHRISTMAS_LISTS, (sources.christmasLists ?? []).filter(valid))
    : [];
  const guides = (sources.buyingGuides ?? [])
    .filter(valid)
    .slice()
    .sort((a, b) => a.title.localeCompare(b.title));

  const candidates: FeaturedInLink[] = [
    ...lists.map((l) => ({ kind: "christmas-list" as const, title: l.title, href: `/blog/${l.slug}` })),
    ...guides.map((g) => ({ kind: "buying-guide" as const, title: g.title, href: `/guides/${g.slug}` })),
    ...(sources.giftGuides ?? [])
      .filter(valid)
      .map((g) => ({ kind: "gift-guide" as const, title: g.title, href: `/gift-guides/${g.slug}` })),
  ];

  const seen = new Set<string>();
  const out: FeaturedInLink[] = [];
  for (const c of candidates) {
    if (out.length >= FEATURED_IN_CAP) break;
    if (seen.has(c.href)) continue;
    seen.add(c.href);
    out.push(c);
  }
  return out;
}
