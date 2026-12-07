import { Fragment } from "react";
import Link from "next/link";
import { sanityClient } from "@/lib/sanity/client";
import { featuredInQuery } from "@/lib/sanity/queries";
import { getGiftGuideMembership } from "@/lib/seo/gift-guide-membership";
import { CHRISTMAS_LIST_SLUGS, selectFeaturedIn } from "@/lib/seo/christmas-lists";

/** Same link style as GiftGuideLink, the line directly above this one. */
const LINK_CLASSES =
  "font-medium text-primary-700 underline underline-offset-4 hover:text-primary-900";

interface TitledSlug {
  title: string;
  slug: string;
}

/**
 * "Featured in: …" on a review: the Christmas lists, buying guides and gift
 * guides that include this toy, at most four (selectFeaturedIn).
 *
 * The related-guides block (InternalLinks pickGuides) chooses by category and
 * age, not by whether a guide features the toy, so a pick's own review did not
 * link the pages it appears on. Titles are the stored ones. Christmas-list
 * links are gated on CHRISTMAS_GIFT_SEASON at request time, so they leave the
 * HTML when the window closes. Renders nothing for a review on no page.
 */
export async function FeaturedIn({
  reviewId,
  className = "",
}: {
  reviewId: string;
  className?: string;
}) {
  const refs = await sanityClient.fetch<{
    buyingGuides: TitledSlug[] | null;
    christmasLists: TitledSlug[] | null;
  } | null>(featuredInQuery, { id: reviewId, christmasSlugs: CHRISTMAS_LIST_SLUGS });
  const membership = await getGiftGuideMembership();
  const links = selectFeaturedIn(
    {
      christmasLists: refs?.christmasLists,
      buyingGuides: refs?.buyingGuides,
      giftGuides: membership[reviewId],
    },
    new Date()
  );
  if (links.length === 0) return null;
  return (
    <p data-featured-in className={`text-sm text-muted-foreground ${className}`}>
      Featured in:{" "}
      {links.map((link, i) => (
        <Fragment key={link.href}>
          {i > 0 && (
            <>
              {" "}
              <span aria-hidden="true">·</span>{" "}
            </>
          )}
          <Link href={link.href} className={LINK_CLASSES}>
            {link.title}
          </Link>
        </Fragment>
      ))}
    </p>
  );
}
