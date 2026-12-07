import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { ShieldCheck } from "lucide-react";
import { sanityClient, urlForImage } from "@/lib/sanity/client";
import { generateOpenGraphMeta } from "@/components/seo/OpenGraphMeta";
import { SITE_URL } from "@/lib/seo/site-config";
import { ScoreBadge } from "@/components/reviews/ScoreBadge";
import { BreadcrumbSchema } from "@/components/seo/BreadcrumbSchema";
import { formatAgeRange } from "@/lib/content/format-age";
import { RecallFlag } from "@/components/recalls/RecallFlag";
import { EmptyState } from "@/components/ui/EmptyState";
import { GiftGuideLink } from "@/components/gifts/GiftGuideLink";
import { PhotoFreeProductCard } from "@/components/reviews/PhotoFreeProductCard";
import { PHOTO_FREE_CARDS } from "@/lib/images/photo-free";
import {
  RECALL_STATE_PROJECTION,
  type PastRecall,
  type PendingRecallRef,
} from "@/lib/recalls/search-window";

export const metadata: Metadata = {
  title: "All Toy Safety Reviews | SafeNest Toys",
  description:
    "Browse every toy with a SafeNest editorial safety assessment — material information, choking-risk research, recall checks, and developmental value, researched by parents.",
  alternates: { canonical: `${SITE_URL}/reviews` },
  ...generateOpenGraphMeta({
    title: "All Toy Safety Reviews | SafeNest Toys",
    description:
      "Browse every toy with a SafeNest editorial safety assessment — material information, choking-risk research, recall checks, and developmental value, researched by parents.",
    url: `${SITE_URL}/reviews`,
  }),
};

interface ReviewListItem {
  _id: string;
  productName: string;
  slug: { current: string };
  ageRange: { minMonths: number; maxMonths: number };
  safetyScore: number;
  developmentScore: number;
  category: { title: string; slug: { current: string } } | null;
  hasActiveRecall: boolean;
  recallCheckedAt?: string | null;
  recallSearchFrom?: string | null;
  recallSearchTo?: string | null;
  pendingRecalls?: PendingRecallRef[] | null;
  pastRecalls?: PastRecall[] | null;
  mainImage?: { asset: { _ref: string }; alt?: string };
}

// All reviews, highest safety score first. Includes mainImage + category for
// rich cards (the shared allToyReviewsQuery omits mainImage, so query inline).
const reviewsIndexQuery = `*[_type == "toyReview"] | order(safetyScore desc) {
  _id,
  productName,
  slug,
  ageRange,
  safetyScore,
  developmentScore,
  category->{title, slug},
  hasActiveRecall,
  ${RECALL_STATE_PROJECTION},
  mainImage
}`;



export default async function ReviewsIndexPage() {
  const reviews = await sanityClient.fetch<ReviewListItem[]>(reviewsIndexQuery);

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 md:px-6 lg:px-8">
      <BreadcrumbSchema
        items={[
          { name: "Home", url: SITE_URL },
          { name: "Reviews", url: `${SITE_URL}/reviews` },
        ]}
      />

      <header className="mb-8">
        <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-foreground">
          All Toy Safety Reviews
        </h1>
        <p className="mt-3 max-w-2xl text-muted-foreground">
          Every toy below has received a SafeNest editorial safety assessment and has been
          checked against publicly available recall information. Scores are editorial
          research tools, not certifications or guarantees. Sorted by safety score, highest first.
        </p>
        <GiftGuideLink className="mt-2" />
        <div className="mt-4 flex items-center gap-2 text-sm text-primary-700">
          <ShieldCheck className="size-4" aria-hidden="true" />
          <span>
            {reviews.length} {reviews.length === 1 ? "review" : "reviews"} and
            growing.
          </span>
        </div>
      </header>

      {reviews.length === 0 ? (
        <EmptyState
          title="No reviews published yet"
          body="We're working through the first batch now. The guides have our reasoning in the meantime."
          action={{ href: "/guides", label: "Read the buying guides" }}
        />
      ) : (
        <ul className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {reviews.map((review) => (
            <li key={review._id}>
              {PHOTO_FREE_CARDS ? (
                <PhotoFreeProductCard
                  productName={review.productName}
                  slug={review.slug}
                  ageRange={review.ageRange}
                  safetyScore={review.safetyScore}
                  category={review.category}
                  hasActiveRecall={review.hasActiveRecall}
                  recallCheckedAt={review.recallCheckedAt}
                  recallSearchFrom={review.recallSearchFrom}
                  recallSearchTo={review.recallSearchTo}
                  pendingRecalls={review.pendingRecalls}
                  pastRecalls={review.pastRecalls}
                />
              ) : (
              <Link
                href={`/reviews/${review.slug.current}`}
                className="group flex h-full flex-col rounded-xl border border-border bg-card p-5 transition-all duration-200 hover:border-primary-200 hover:shadow-lg"
              >
                {/*
                  Product shots are cropped by neither Sanity nor CSS here.
                  Requesting 400x260 from a square source made the builder emit
                  a `rect` that cut the top and bottom off every photo, and
                  object-cover then cropped what survived a second time. A
                  browsing grid where no product is fully visible is a poor way
                  to choose a toy.
                */}
                {review.mainImage ? (
                  <div className="relative mb-4 aspect-[4/3] w-full overflow-hidden rounded-lg bg-white">
                    <Image
                      src={urlForImage(review.mainImage).width(600).url()}
                      alt={review.mainImage.alt || review.productName}
                      fill
                      className="object-contain transition-transform duration-300 group-hover:scale-105"
                      sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                    />
                  </div>
                ) : (
                  <div className="mb-4 flex aspect-[4/3] w-full items-center justify-center rounded-lg bg-muted text-4xl">
                    🧸
                  </div>
                )}

                <h2 className="text-lg font-medium text-card-foreground transition-colors group-hover:text-primary-600">
                  {review.productName}
                </h2>

                <p className="mt-1 text-sm text-muted-foreground">
                  Ages: {formatAgeRange(review.ageRange.minMonths, review.ageRange.maxMonths)}
                  {review.category && <> · {review.category.title}</>}
                </p>

                {/*
                  mt-auto, not mt-4: the card is already `flex h-full flex-col`,
                  so pushing the scores to the bottom aligns them across a row.
                  With a fixed top margin they sat wherever the title ended, and
                  a two-line name like "Lovevery The Play Kits (0-12 months)"
                  dropped its dials below those of the cards beside it.
                */}
                <div className="mt-auto flex items-center gap-5 pt-4">
                  <ScoreBadge score={review.safetyScore} label="Safety" size="sm" />
                  <ScoreBadge
                    score={review.developmentScore}
                    label="Development"
                    size="sm"
                  />
                </div>

                {review.hasActiveRecall && (
                  <span className="mt-3 inline-block">
                    <RecallFlag />
                  </span>
                )}
              </Link>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
