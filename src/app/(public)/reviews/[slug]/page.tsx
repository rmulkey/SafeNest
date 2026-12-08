/**
 * Toy Review Page - Full review with ISR (on-demand revalidation via webhooks).
 *
 * Displays all review content: product name, age range, materials, choking hazard,
 * certifications, pros, cons, alternatives, safety/development score breakdowns,
 * and an active recall banner if applicable.
 *
 * Requirements: 1.1, 3.4, 11.2
 */

import { notFound } from "next/navigation";
import { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";

import { sanityClient, urlForImage } from "@/lib/sanity/client";
import { generateOpenGraphMeta } from "@/components/seo/OpenGraphMeta";
import { SITE_URL } from "@/lib/seo/site-config";
import { toyReviewBySlugQuery } from "@/lib/sanity/queries";
import { SafetyScoreDisplay } from "@/components/reviews/SafetyScoreDisplay";
import { EvidenceSection } from "@/components/reviews/EvidenceSection";
import {
  PurchaseDecisionPanel,
  type MerchantOption,
} from "@/components/reviews/PurchaseDecisionPanel";
import { assessSafety } from "@/lib/scoring/assess-safety";
import {
  getLinkableToyTypes,
  slugifyToyType,
} from "@/lib/seo/programmatic-pages";
import {
  qualifyClaimList,
  qualifyClaimText,
  QUALIFIED_CLAIM_NOTE,
} from "@/lib/content/qualify-claims";
import {
  certificationAttributionSentence,
  recallSearchStatement,
} from "@/lib/content/evidence";
import {
  recallMatchOnFile,
  type PastRecall,
  type PendingRecallRef,
} from "@/lib/recalls/search-window";
import { DevelopmentScoreDisplay } from "@/components/reviews/DevelopmentScoreDisplay";
import { InternalLinks } from "@/components/seo/InternalLinks";
import { BreadcrumbSchema } from "@/components/seo/BreadcrumbSchema";
import { JsonLd } from "@/components/seo/JsonLd";
import { generateReviewJsonLd } from "@/lib/seo/structured-data";
import { type StoredAffiliateLink } from "@/lib/affiliate/hand-verified";
import { StickyBuyBar } from "@/components/affiliate/StickyBuyBar";
import { formatAgeRange, manufacturerAgeLabel } from "@/lib/content/format-age";
import { buildReviewDescription } from "@/lib/seo/review-description";
import { ReviewBuyBox } from "@/components/reviews/ReviewBuyBox";
import { PastRecallNotice } from "@/components/recalls/PastRecallNotice";
import { editorialScoreSummary } from "@/lib/content/review-verdict";
import { GiftGuideLink } from "@/components/gifts/GiftGuideLink";
import { FeaturedIn } from "@/components/seo/FeaturedIn";
import { AfterUnwrappingCheck } from "@/components/reviews/AfterUnwrappingCheck";

interface ToyReview {
  _id: string;
  productName: string;
  /** Manufacturer, used for the Product brand in Review structured data. */
  brand?: string | null;
  slug: { current: string };
  ageRange: { minMonths: number; maxMonths: number };
  category: { _id: string; title: string; slug: { current: string } } | null;
  materialSafety: number;
  chokingRisk: number;
  recallHistory: number;
  certificationPresence: number;
  motorSkills: number;
  cognitiveSkills: number;
  sensoryEngagement: number;
  safetyScore: number;
  developmentScore: number;
  materials: string[];
  chokingHazardAssessment: string;
  certifications: string[] | null;
  pros: string[];
  cons: string[];
  alternatives:
    | {
        _id: string;
        productName: string;
        slug: { current: string };
        safetyScore: number;
        developmentScore: number;
      }[]
    | null;
  affiliateLinks: (StoredAffiliateLink & { partnerId: string; tag: string })[] | null;
  body: unknown;
  hasActiveRecall: boolean;
  factorEvidence?: Record<string, string> | null;
  certificationEvidence?: Array<{ certification?: string; status?: string; sourceUrl?: string }> | null;
  reviewedBy?: string | null;
  lastReviewedAt?: string | null;
  recallCheckedAt?: string | null;
  /** The window the last recall search covered (RECALL_STATE_PROJECTION). */
  recallSearchFrom?: string | null;
  recallSearchTo?: string | null;
  /** Unresolved match candidates; their recall dates narrow the no-match window. */
  pendingRecalls?: PendingRecallRef[] | null;
  /** Owner-confirmed match candidates. */
  pastRecalls?: PastRecall[] | null;
  publishedAt?: string | null;
  needsReview: boolean;
  mainImage?: { asset: { _ref: string }; alt?: string };
  /** The image asset's creditLine; recorded only from a brand's permission. */
  imageCredit?: string | null;
}

interface PageProps {
  params: Promise<{ slug: string }>;
}

async function getReview(slug: string): Promise<ToyReview | null> {
  return sanityClient.fetch<ToyReview | null>(toyReviewBySlugQuery, { slug });
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const review = await getReview(slug);

  if (!review) {
    return { title: "Review Not Found" };
  }

  /*
   * Title budget.
   *
   * Google renders roughly 60 characters. The previous frame —
   * " Safety Review - Score 94/100" — spent 29 of them on boilerplate, which
   * left only 41 of 138 review titles inside the budget; product names here run
   * to a median of 37 characters and a maximum of 78. The frame below costs 16,
   * bringing 110 of 138 inside it.
   *
   * Measured alternatives, titles at or under 60 chars out of 138:
   *   " Safety Review - Score 94/100"  (old)   41
   *   " Safety Review 94/100"                  91
   *   " Review: Safety 94/100"                 83
   *   " — Safety 94/100"              (this)  110
   *   " Safety Review"                        117
   *
   * The last option scores highest only by deleting the score, which is the one
   * element of this title no competitor can copy and the strongest reason for a
   * parent to click. Keeping it costs 7 titles and is worth it.
   *
   * Product names are deliberately NOT truncated. Trimming "Melissa & Doug
   * Self-Correcting Alphabet Wooden Puzzles with Storage Box" to fit would drop
   * real query terms to satisfy a presentational metric, and an over-long title
   * is truncated for display rather than penalised — Google still reads all of
   * it. Around 28 titles stay above 60 because the name alone exceeds it.
   */
  const baseTitle = `${review.productName} — Safety ${review.safetyScore}/100`;
  const TITLE_SUFFIX = " | SafeNest Toys";
  const title =
    baseTitle.length + TITLE_SUFFIX.length <= 60
      ? `${baseTitle}${TITLE_SUFFIX}`
      : baseTitle;
  /*
   * The description answers the recall lookup that actually ranks on these
   * pages, in the same audited words the page body uses. Built in
   * src/lib/seo/review-description.ts, which documents the Search Console
   * evidence and how the 160-character budget is spent.
   */
  const description = buildReviewDescription({
    productName: review.productName,
    safetyScore: review.safetyScore,
    ageRange: review.ageRange,
    hasActiveRecall: recallMatchOnFile(review),
    recallSearch: review,
  });
  const url = `${SITE_URL}/reviews/${slug}`;

  return {
    title,
    description,
    keywords: [
      `${review.productName} safety`,
      `${review.productName} review`,
      "toy safety review",
      "is it safe for babies",
      "choking hazard assessment",
    ],
    alternates: {
      canonical: url,
    },
    ...generateOpenGraphMeta({
      title,
      description,
      url,
      type: "article",
    }),
  };
}



/** First non-blank entry of a list, or null. Never invents a value. */
function firstNonEmpty(list: string[] | null | undefined): string | null {
  return list?.find((v) => typeof v === "string" && v.trim().length > 0) ?? null;
}

/**
 * Second distinct non-blank entry, used for "Main limitation" so it does not
 * simply repeat "Not ideal for". Falls back to null, and the caller then reuses
 * the first con rather than fabricating a different limitation.
 */
function secondNonEmpty(list: string[] | null | undefined): string | null {
  const found = (list ?? []).filter(
    (v) => typeof v === "string" && v.trim().length > 0
  );
  return found.length > 1 ? found[1] : null;
}

/**
 * Display name for an affiliate partner id. Unknown partners fall back to the
 * raw id rather than being labelled "Amazon", which would misattribute the link.
 */
function merchantNameFor(partnerId: string): string {
  const known: Record<string, string> = {
    amazon: "Amazon",
    target: "Target",
    walmart: "Walmart",
  };
  return known[partnerId?.toLowerCase()] ?? partnerId ?? "the merchant";
}

export default async function ToyReviewPage({ params }: PageProps) {
  const { slug } = await params;

  const review = await getReview(slug);

  if (!review) {
    notFound();
  }

  // Which of this toy's materials have a /safe-toys page to link to. Only 20 of
  // the catalog's 140 materials clear MIN_REVIEWS_FOR_PAGE, so the set is checked
  // rather than assumed — linking every material would create 120 broken links.
  const linkableMaterials = await getLinkableToyTypes();

  // Computed once and shared by the evidence section, the purchase panel and the
  // sticky bar, so all three report the same confidence and cannot disagree.
  const assessment = assessSafety(
    {
      materialSafety: review.materialSafety,
      chokingRisk: review.chokingRisk,
      recallHistory: review.recallHistory,
      certificationPresence: review.certificationPresence,
    },
    review.factorEvidence ?? {},
    { recallCheckedAt: review.recallCheckedAt ?? null }
  );
  // The recall sentence, computed once from the stored search window so every
  // place on the page that states it states the same window.
  const recallMatch = recallMatchOnFile(review);
  const recallLine = recallSearchStatement(review, recallMatch);

  const merchants: MerchantOption[] = (review.affiliateLinks ?? []).map(
    (link) => ({
      merchant: merchantNameFor(link.partnerId),
      url: link.url,
      affiliate: Boolean(link.tag),
      tag: link.tag,
      // No priceCheckedAt in the data model, so none is passed. The panel
      // renders no date rather than inventing one.
    })
  );

  // Pros and cons are seeded from the same marketing copy as the assessment
  // ("Non-toxic finishes", "Safe from 1 year"), so they get the same
  // qualification before they reach the purchase panel or the lists (G-08).
  const pros = qualifyClaimList(review.pros);
  const cons = qualifyClaimList(review.cons);

  // Conservative fallbacks. Each is an existing editorial field, used verbatim;
  // when the field is absent the row is dropped instead of being generated.
  const bestFor = firstNonEmpty(pros);
  const notIdealFor = firstNonEmpty(cons);
  const mainLimitation = secondNonEmpty(cons) ?? notIdealFor;

  // Recorded provenance for each certification claim, in the order the claims
  // are listed. Looked up rather than assumed: most of the catalog has no source
  // on file, and the attribution sentence has to say so.
  const certificationStatuses = (review.certifications ?? []).map(
    (c) =>
      review.certificationEvidence?.find((e) => e.certification === c)?.status
  );

  return (
    <div className="max-w-4xl mx-auto px-4 py-8 md:py-12 pb-24 lg:pb-12">
      <BreadcrumbSchema
        items={[
          { name: "Home", url: SITE_URL },
          { name: "Reviews", url: `${SITE_URL}/reviews` },
          { name: review.productName, url: `${SITE_URL}/reviews/${slug}` },
        ]}
      />

      {/* Review markup, so the editorial assessment is eligible for a rating in
          search results. Emitted as a critic Review with itemReviewed rather
          than a Product carrying aggregateRating: an aggregate of one, authored
          by the publisher, is self-serving markup and against Google's policy.

          The score is suppressed here exactly as it is in the page body when the
          evidence is insufficient — structured data must not assert a precision
          the visible page withholds. */}
      {assessment.confidence !== "insufficient" && (
        <JsonLd
          data={generateReviewJsonLd({
            productName: review.productName,
            brand: review.brand ?? undefined,
            safetyScore: review.safetyScore,
            reviewBody: qualifyClaimText(review.chokingHazardAssessment).text,
            url: `${SITE_URL}/reviews/${slug}`,
            image: review.mainImage
              ? urlForImage(review.mainImage).width(1200).url()
              : undefined,
            datePublished: review.publishedAt ?? undefined,
            authorName: review.reviewedBy ?? undefined,
            publisherUrl: SITE_URL,
          })}
        />
      )}
      {/* Recall Banner */}
      {review.hasActiveRecall && (
        <div
          className="mb-6 rounded-lg border border-safety-low bg-red-50 p-4 text-safety-low"
          role="alert"
        >
          <span className="font-semibold">⚠️ Active Recall Alert</span>
          <p className="text-sm mt-1">
            This product has an active recall. Please check the latest safety
            notices before purchasing.
          </p>
        </div>
      )}

      {/* Header */}
      <header className="mb-8">
        <h1 className="text-3xl md:text-4xl font-bold mb-2">
          {review.productName}
        </h1>
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          <span>
            Ages: {formatAgeRange(review.ageRange.minMonths, review.ageRange.maxMonths)}
          </span>
          {review.category && (
            <>
              <span>·</span>
              <Link
                href={`/categories/${review.category.slug.current}`}
                className="tap-safe hover:text-primary-500 underline"
              >
                {review.category.title}
              </Link>
            </>
          )}
        </div>
      </header>
      {/* Owner-confirmed CPSC recalls, above every buy button. */}
      <PastRecallNotice recalls={review.pastRecalls ?? []} />

      {/*
        Product image — shows the whole toy.

        This asked Sanity for 900x500 from product photography that is square,
        and the builder honours a mismatched aspect by cropping the source: the
        URL came back with `rect=0,178,800,444`, discarding the top and bottom
        178px of an 800x800 image. object-contain could not recover it because
        the crop had already happened server-side, so every review showed the
        middle 55% of its product — the stacking cups lost their top and base,
        and "Bubbling" was sliced off the submarine's box.

        Requesting width only keeps the source proportional, and a 4:3 box suits
        a square subject far better than 16:9 did. Letterboxing is the standard
        retail treatment and is the right trade for a site whose entire purpose
        is looking at the product.

        The panel is white rather than bg-muted because these photographs have
        white backgrounds: against grey, the letterbox showed as two visible
        bars down the sides and read as a framing bug. White makes the padding
        disappear into the photo.
      */}
      <div
        className={
          review.mainImage
            ? "mb-8 lg:grid lg:grid-cols-2 lg:items-start lg:gap-6"
            : "mb-8"
        }
      >
        {/*
          At lg the image and the buy box sit side by side, so the buy box's
          recall, score and age lines stay on the first screen at 1280x800.
          The buy box is one vertical stack with the disclosure directly
          before the buttons.
        */}
        {review.mainImage && (
          <div className="mb-6 lg:mb-0">
            <div className="relative w-full aspect-[4/3] max-h-[420px] rounded-xl overflow-hidden bg-white border border-border">
              <Image
                src={urlForImage(review.mainImage).width(900).url()}
                alt={review.mainImage.alt || review.productName}
                fill
                className="object-contain"
                sizes="(min-width: 1024px) 432px, 100vw"
                priority
              />
            </div>
            {review.imageCredit && (
              <p className="mt-2 text-xs text-muted-foreground">{review.imageCredit}</p>
            )}
          </div>
        )}
        {review.affiliateLinks && review.affiliateLinks.length > 0 && (
          <ReviewBuyBox
            productName={review.productName}
            productId={review.slug?.current ?? review.productName}
            links={review.affiliateLinks}
            brand={review.brand}
            recallLine={recallLine}
            scoreLine={editorialScoreSummary(
              review.safetyScore,
              assessment.confidence
            )}
            ageLine={
              review.ageRange
                ? manufacturerAgeLabel(
                    review.ageRange.minMonths,
                    review.ageRange.maxMonths
                  )
                : undefined
            }
          />
        )}
      </div>
      <GiftGuideLink ageRange={review.ageRange} className="-mt-4 mb-8" />
      <FeaturedIn reviewId={review._id} className="-mt-6 mb-8" />

      {/* Score Displays */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-8">
        {/* Fed from the same assessment as the evidence section below, so the
            two cannot label the same factor differently or disagree about what
            evidence supports it. */}
        <SafetyScoreDisplay
          score={review.safetyScore}
          factors={assessment.factors}
        />
        <DevelopmentScoreDisplay
          score={review.developmentScore}
          breakdown={{
            motorSkills: review.motorSkills,
            cognitiveSkills: review.cognitiveSkills,
            sensoryEngagement: review.sensoryEngagement,
          }}
        />
      </section>

      {/* Materials */}
      <section className="mb-6">
        <h2 className="text-xl font-semibold mb-2">Materials</h2>
        {/* Materials link to their /safe-toys page where one exists.
            
            Those 20 pages previously had no inbound link from anywhere on the
            site — they existed only in the sitemap, so a crawler could reach them
            but a reader never could. This is also the natural cross-link: a
            parent reading that a toy is solid wood is exactly the person who
            wants every solid-wood toy.

            The raw material carries the link and the qualified text is displayed,
            because qualifyClaimList rewrites the wording and the slug must be
            built from the stored value. */}
        <ul className="list-disc list-inside text-sm space-y-1">
          {(review.materials ?? []).map((raw, i) => {
            const label = qualifyClaimText(raw).text;
            if (!label) return null;
            return (
              <li key={i}>
                {linkableMaterials.has(raw) ? (
                  <Link
                    href={`/safe-toys/${slugifyToyType(raw)}`}
                    className="underline decoration-dotted underline-offset-2 hover:text-primary-600"
                  >
                    {label}
                  </Link>
                ) : (
                  label
                )}
              </li>
            );
          })}
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">
          Material descriptions are as reported by the manufacturer or retailer.
          SafeNest has not independently verified them.
        </p>
      </section>

      {/* Choking Hazard Assessment */}
      <section className="mb-6">
        <h2 className="text-xl font-semibold mb-2">
          Choking Hazard Research
        </h2>
        {/* Seeded text contained absolute verdicts such as "No choking hazard.
            Safe for 6m+." which SafeNest cannot support. qualifyClaimText
            attributes and hedges them at render time; the stored content is not
            mutated, so an editor can still revise the original. */}
        <p className="text-sm text-muted-foreground">
          {qualifyClaimText(review.chokingHazardAssessment).text}
        </p>
        <p className="mt-2 text-xs text-muted-foreground">
          {QUALIFIED_CLAIM_NOTE} Follow the current packaging, warnings and
          supervision guidance.
        </p>
      </section>
      <AfterUnwrappingCheck reviewId={review._id} />

      {/* Certifications */}
      {review.certifications && review.certifications.length > 0 && (
        <section className="mb-6">
          <h2 className="text-xl font-semibold mb-2">Certifications</h2>
          {/* Attribution matters, and it has to match what was actually
              recorded. This line used to read "Manufacturer-reported" for every
              product, which contradicted the disclosure further down the page
              whenever no source was on file for the claims. Both now come from
              certificationAttributionSentence. */}
          <p className="mb-2 text-sm text-muted-foreground">
            {certificationAttributionSentence(certificationStatuses)}
          </p>
          <div className="flex flex-wrap gap-2">
            {review.certifications.map((cert, i) => (
              <span
                key={i}
                className="inline-block rounded-full bg-muted px-3 py-1 text-xs font-medium"
              >
                {cert}
              </span>
            ))}
          </div>
        </section>
      )}

      {/* Pros & Cons — labelled as editorial opinion.
          Entries such as "Premium materials" and "Beautiful design" are
          judgements, not verified safety facts, so the section states whose
          judgement it is rather than letting them read as findings. */}
      <section aria-labelledby="opinion-heading" className="mb-6">
        <h2 id="opinion-heading" className="text-xl font-semibold mb-1">
          What we liked, and what we didn&apos;t
        </h2>
        <p className="mb-3 text-xs text-muted-foreground">
          SafeNest&apos;s editorial opinion, based on publicly available product
          information. These are preferences and observations, not verified
          safety findings.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <h3 className="text-lg font-semibold mb-2 text-safety-high">Pros</h3>
            <ul className="space-y-1 text-sm">
              {pros.map((pro, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="text-safety-high mt-0.5" aria-hidden="true">
                    &#10003;
                  </span>
                  <span>{pro}</span>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="text-lg font-semibold mb-2 text-safety-low">Cons</h3>
            <ul className="space-y-1 text-sm">
              {cons.map((con, i) => (
                <li key={i} className="flex items-start gap-2">
                  <span className="text-safety-low mt-0.5" aria-hidden="true">
                    &#10007;
                  </span>
                  <span>{con}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* Alternatives */}
      {review.alternatives && review.alternatives.length > 0 && (
        <section className="mb-6">
          <h2 className="text-xl font-semibold mb-3">Alternatives</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {review.alternatives.map((alt) => (
              <Link
                key={alt._id}
                href={`/reviews/${alt.slug.current}`}
                className="block rounded-lg border border-border p-3 hover:border-primary-400 transition-colors"
              >
                <p className="font-medium text-sm">{alt.productName}</p>
                <div className="flex gap-3 mt-1 text-xs text-muted-foreground">
                  <span>Safety: {alt.safetyScore}</span>
                  <span>Dev: {alt.developmentScore}</span>
                </div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Evidence area. One component, so the four factors and the
          "how we assessed" disclosure cannot be separated by a component
          boundary — which is how "Certification claims" previously ended up
          rendering after the disclosure in the streamed HTML. */}
      <EvidenceSection
        assessment={assessment}
        storedScore={review.safetyScore}
        certifications={review.certifications}
        certificationEvidence={review.certificationEvidence}
        recallStatement={recallLine}
        reviewedBy={review.reviewedBy}
        publishedAt={review.publishedAt}
        lastReviewedAt={review.lastReviewedAt}
      />

      {/* Purchase decision panel. Every row is derived from data that already
          exists on the review; a row with no trustworthy source is omitted
          rather than filled in. */}
      {merchants.length > 0 && (
        <PurchaseDecisionPanel
          productName={review.productName}
          productId={review.slug?.current ?? review.productName}
          merchants={merchants}
          ageMinMonths={review.ageRange?.minMonths}
          ageMaxMonths={review.ageRange?.maxMonths}
          confidence={assessment.confidence}
          bestFor={bestFor}
          notIdealFor={notIdealFor}
          mainLimitation={mainLimitation}
          safetyScore={review.safetyScore}
        />
      )}

      {/* Internal Links - Related Content (Requirement 4.3) */}
      <InternalLinks
        currentDocId={review._id}
        categoryId={review.category?._id}
        ageRange={review.ageRange}
      />

      {/* Sticky mobile buy bar */}
      {review.affiliateLinks && review.affiliateLinks.length > 0 && (
        <StickyBuyBar
          productName={review.productName}
          url={review.affiliateLinks[0].url}
          tag={review.affiliateLinks[0].tag}
          safetyScore={review.safetyScore}
          confidence={assessment.confidence}
        />
      )}
    </div>
  );
}
