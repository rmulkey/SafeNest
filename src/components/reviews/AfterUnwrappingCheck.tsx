import Link from "next/link";
import { sanityClient } from "@/lib/sanity/client";
import { blogPostTitleBySlugQuery } from "@/lib/sanity/queries";
import {
  AFTER_UNWRAPPING_MAGNET_CHECK,
  MAGNET_POST_SLUG,
  isMagnetToyReview,
} from "@/lib/content/after-unwrapping";

/**
 * "After unwrapping" on the magnet-toy reviews: look for cracked pieces, take
 * damaged ones out of play, keep the packaging with the model number. Both 2026
 * magnetic-cube recalls describe magnets that come loose when a cube breaks or
 * opens. Renders nothing on any other review. The link text is the magnet
 * post's stored title.
 */
export async function AfterUnwrappingCheck({ reviewId }: { reviewId: string }) {
  if (!isMagnetToyReview(reviewId)) return null;
  const title = await sanityClient.fetch<string | null>(blogPostTitleBySlugQuery, {
    slug: MAGNET_POST_SLUG,
  });
  return (
    <section aria-labelledby="after-unwrapping-heading" data-after-unwrapping className="mb-6">
      <h2 id="after-unwrapping-heading" className="text-xl font-semibold mb-2">
        After unwrapping
      </h2>
      <ul className="ml-5 list-disc space-y-1 text-sm text-muted-foreground">
        {AFTER_UNWRAPPING_MAGNET_CHECK.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      {title && (
        <p className="mt-2 text-sm text-muted-foreground">
          More on magnets:{" "}
          <Link
            href={`/blog/${MAGNET_POST_SLUG}`}
            className="font-medium text-primary-700 underline underline-offset-4 hover:text-primary-900"
          >
            {title}
          </Link>
        </p>
      )}
    </section>
  );
}
