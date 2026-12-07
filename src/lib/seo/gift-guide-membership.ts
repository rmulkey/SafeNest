import { cacheLife } from "next/cache";
import { GIFT_GUIDES, getGiftGuideProducts } from "./gift-guides";

export interface GiftGuideRef {
  slug: string;
  title: string;
}

/**
 * Which gift guides list each review, keyed by review _id, in GIFT_GUIDES order.
 *
 * Gift guides choose their picks in code (getGiftGuideProducts), so no Sanity
 * reference records membership. Running the seven guide queries on every review
 * view is too many, so the result is cached for hours: a catalog change can take
 * up to an hour to show in a review's "Featured in" line.
 */
export async function getGiftGuideMembership(): Promise<Record<string, GiftGuideRef[]>> {
  "use cache";
  cacheLife("hours");
  const membership: Record<string, GiftGuideRef[]> = {};
  const picksPerGuide = await Promise.all(GIFT_GUIDES.map((guide) => getGiftGuideProducts(guide)));
  GIFT_GUIDES.forEach((guide, i) => {
    for (const product of picksPerGuide[i]) {
      (membership[product._id] ??= []).push({ slug: guide.slug, title: guide.title });
    }
  });
  return membership;
}
