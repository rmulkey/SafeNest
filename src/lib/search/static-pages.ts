import { GIFT_GUIDES } from "@/lib/seo/gift-guides";
import {
  CANONICAL_AGE_SLUGS,
  formatAgeParamLabel,
} from "@/lib/seo/programmatic-pages";
import type { SearchablePage } from "./filter";

/**
 * Words each best-toys age page should be found by. Parents search by age the
 * way they say it ("3 year old", "18 months", "newborn"), and the page titles
 * only carry the range ("1–2 years").
 */
const AGE_PAGE_KEYWORDS: Record<string, string> = {
  "0-6-months": "newborn baby infant 0 1 2 3 4 5 6 months",
  "6-12-months": "baby infant 6 7 8 9 10 11 12 months",
  "1-2-years": "toddler 1 year old 2 year old 12 18 24 months",
  "2-3-years": "toddler 2 year old 3 year old 24 30 36 months",
  "3-plus-years": "preschool 3 year old 4 year old 5 year old",
};

/**
 * The pages search can find that are defined in code rather than Sanity: the
 * gift-guide hub and guides, the best-toys age pages, and the recalls page.
 * Titles come from GIFT_GUIDES and formatAgeParamLabel, never retyped.
 *
 * Only the hub carries "christmas": tagging every guide with it would fill the
 * result cap with guides and push the Christmas articles out.
 */
export function staticSearchPages(): SearchablePage[] {
  return [
    {
      kind: "Gift guides",
      title: "Gift guides",
      href: "/gift-guides",
      keywords: "gift gifts present presents christmas holiday birthday",
    },
    ...GIFT_GUIDES.map(
      (guide): SearchablePage => ({
        kind: "Gift guide",
        title: guide.title,
        href: `/gift-guides/${guide.slug}`,
        keywords: guide.description,
      })
    ),
    ...CANONICAL_AGE_SLUGS.map(
      (slug): SearchablePage => ({
        kind: "Best toys by age",
        title: `Best toys for ${formatAgeParamLabel(slug)}`,
        href: `/best-toys/${slug}`,
        keywords: AGE_PAGE_KEYWORDS[slug],
      })
    ),
    {
      kind: "Recalls",
      title: "Toy recalls from the CPSC",
      href: "/recalls",
      keywords: "recall recalls cpsc",
    },
  ];
}
