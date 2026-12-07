import Link from "next/link";
import Image from "next/image";
import type { Metadata } from "next";
import { cacheLife } from "next/cache";
import { Shield, Baby, Blocks, TreePine, BookOpen } from "lucide-react";
import { sanityClient } from "@/lib/sanity/client";
import { urlForImage } from "@/lib/sanity/client";
import {
  featuredToyReviewsQuery,
  latestBlogPostsQuery,
  approvedTestimonialsQuery,
  approvedEndorsementsQuery,
  christmasListTitlesQuery,
} from "@/lib/sanity/queries";
import { ScoreBadge } from "@/components/reviews/ScoreBadge";
import { ToyFinder } from "@/components/finder/ToyFinder";
import { TrustSection } from "@/components/trust/TrustSection";
import { FounderStrip } from "@/components/trust/FounderStrip";
import { NewsletterForm } from "@/components/newsletter/NewsletterForm";
import {
  NEWSLETTER_HEADING,
  NEWSLETTER_PITCH,
} from "@/lib/content/newsletter-copy";
import { generateOpenGraphMeta } from "@/components/seo/OpenGraphMeta";
import { SITE_URL } from "@/lib/seo/site-config";
import { getReviewCount, reviewCountLabel } from "@/lib/content/site-stats";
import { FAQSchema } from "@/components/seo/FAQSchema";
import { OrganizationSchema } from "@/components/seo/OrganizationSchema";
import { WebSiteSchema } from "@/components/seo/WebSiteSchema";
import { formatAgeRange as formatAgeRangeMonths } from "@/lib/content/format-age";
import { RecallFlag } from "@/components/recalls/RecallFlag";
import { isInSeason } from "@/lib/content/seasonal";
import {
  CHRISTMAS_GIFT_SEASON,
  holidayGiftGuides,
} from "@/lib/seo/gift-guide-links";
import {
  CHRISTMAS_LIST_SLUGS,
  christmasListsForGiftGuide,
  type StoredList,
} from "@/lib/seo/christmas-lists";
import { StripListLinks } from "@/components/gifts/ChristmasListLinks";

export const metadata: Metadata = {
  title: "SafeNest Toys — Safer Toys, Smarter Play, Built by Parents",
  // Kept under ~160 chars so it isn't truncated in search results.
  description:
    "Independent toy safety reviews scored out of 100 for babies & toddlers — built by parents to help families choose safer, smarter toys with confidence.",
  keywords: [
    "toy safety reviews",
    "safe toys for babies",
    "toddler toy safety",
    "toy safety scores",
    "developmental toys",
    "baby toy reviews",
    "CPSC toy recalls",
    "non-toxic toys",
  ],
  alternates: {
    canonical: SITE_URL,
  },
  ...generateOpenGraphMeta({
    title: "SafeNest Toys — Safer Toys, Smarter Play, Built by Parents",
    description:
      "Independent toy safety reviews scored out of 100 for babies & toddlers — built by parents to help families choose safer, smarter toys with confidence.",
    url: SITE_URL,
  }),
};

interface ToyReview {
  _id: string;
  productName: string;
  slug: { current: string };
  ageRange: { minMonths: number; maxMonths: number };
  safetyScore: number;
  developmentScore: number;
  materials: string[];
  hasActiveRecall: boolean;
  mainImage?: { asset: { _ref: string }; alt?: string };
}

interface BlogPostSummary {
  _id: string;
  title: string;
  slug: { current: string };
  publishedAt: string;
  excerpt: string;
}

interface Testimonial {
  _id: string;
  quote: string;
  authorName: string;
  authorContext?: string;
  avatar?: { asset: { _ref: string }; alt?: string };
}

interface Endorsement {
  _id: string;
  name: string;
  credentials: string;
  affiliation?: string;
  quote: string;
  headshot?: { asset: { _ref: string }; alt?: string };
  profileUrl?: string;
}

/**
 * Thin adapter over the centralised formatter. The local implementation this
 * replaced emitted "6mo – 3yr" and "1 – 5 years".
 */
function formatAgeRange(ageRange: { minMonths: number; maxMonths: number }) {
  return formatAgeRangeMonths(ageRange.minMonths, ageRange.maxMonths);
}

function formatDate(dateString: string) {
  return new Date(dateString).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

// Age labels come from the centralised formatter so the cards read the same as
// every review, card and guide. The abbreviated "0–6 mo" / "1–2 yr" forms these
// replaced were the last hand-written age strings on the site.
const ageCards = [
  { href: "/best-toys/0-6-months", label: "Newborn", age: formatAgeRangeMonths(0, 6), icon: Baby },
  { href: "/best-toys/6-12-months", label: "Explorer", age: formatAgeRangeMonths(6, 12), icon: Baby },
  { href: "/best-toys/1-2-years", label: "Toddler", age: formatAgeRangeMonths(12, 24), icon: Blocks },
  { href: "/best-toys/2-3-years", label: "Builder", age: formatAgeRangeMonths(24, 36), icon: TreePine },
  { href: "/best-toys/3-plus-years", label: "Preschool", age: "3 years and up", icon: BookOpen },
];

const homepageFaqs = [
  {
    question: "How do you score toy safety?",
    answer:
      "We evaluate toys on four criteria: material safety, choking risk, recall history, and certification presence. Each is scored and combined into a weighted safety score out of 100.",
  },
  {
    question: "What certifications should I look for in baby toys?",
    answer:
      "Look for ASTM F963, CPSIA compliance, EN 71 (European standard), and voluntary marks like the JPMA seal. Our reviews flag which certifications each toy carries.",
  },
  {
    question: "How often is toy recall information updated?",
    answer:
      "We synchronise the U.S. CPSC public recall database on a scheduled daily job and publish the last successful sync time on our recalls page, so you can see exactly how current the data is. Recalls we match to a reviewed toy are flagged on that review. Always follow the official CPSC notice for final instructions.",
  },
  {
    question: "Are your reviews independent?",
    answer:
      "Yes. SafeNest Toys accepts no sponsorships or paid placements. Our revenue comes from affiliate links, but they never influence scores. See our transparency page for details.",
  },
  {
    question: "What age ranges do you cover?",
    answer:
      "We cover toys for children from newborn (0 months) through preschool (5+ years), with particular focus on the 0–3 age range where safety risks are highest.",
  },
];

export default async function HomePage() {
  'use cache'
  cacheLife('minutes')
  const [featuredReviews, latestArticles, testimonials, endorsements, reviewCount, listTitles] =
    await Promise.all([
      sanityClient.fetch<ToyReview[]>(featuredToyReviewsQuery),
      // blogPost, not safetyArticle: these link to /blog/{slug}, and that route
      // resolves blogPost only. See latestSafetyArticlesQuery for the history.
      sanityClient.fetch<BlogPostSummary[]>(latestBlogPostsQuery),
      sanityClient.fetch<Testimonial[]>(approvedTestimonialsQuery),
      sanityClient.fetch<Endorsement[]>(approvedEndorsementsQuery),
      // Single source of truth for the review-count claim. Renders nothing when
      // unavailable rather than showing a stale or invented figure.
      getReviewCount(),
      // Christmas lists under the 2-year, 3-year and 4-to-6 strip cards.
      sanityClient.fetch<StoredList[]>(christmasListTitlesQuery, {
        slugs: CHRISTMAS_LIST_SLUGS,
      }),
    ]);
  // Inside the 'use cache' scope above, so the date check is cached with the
  // page (cacheLife minutes) rather than making the page dynamic.
  const giftGuides = holidayGiftGuides();
  const giftHeading = isInSeason(CHRISTMAS_GIFT_SEASON)
    ? "Christmas gifts by age"
    : "Gift guides by age";

  return (
    <div className="flex flex-col pb-16">
      <OrganizationSchema />
      <WebSiteSchema />
      <FAQSchema items={homepageFaqs} />

      {/* Hero Section */}
      <section className="relative bg-gradient-to-br from-primary-50 via-background to-secondary-50 py-12 md:py-16">
        <div className="mx-auto max-w-7xl px-4 md:px-6 lg:px-8 text-center">
          <h1 className="text-3xl md:text-5xl font-semibold text-primary-900 tracking-tight leading-tight">
            Safe play starts with
            <br className="hidden sm:block" />
            <span className="text-primary-600"> informed choices</span>
          </h1>
          <p className="mt-4 text-lg md:text-xl text-primary-700/80 max-w-2xl mx-auto">
            Tell us about your child and we&apos;ll match them with
            parent-researched toys scored for safety and development.
          </p>

          {/* Interactive Toy Finder — fills the hero, captures intent */}
          <div className="mt-8">
            <ToyFinder />
          </div>

          {/* Secondary links */}
          <div className="mt-6 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-sm">
            <Link
              href="/reviews"
              className="tap-safe font-medium text-primary-700 hover:text-primary-900 underline-offset-4 hover:underline"
            >
              Browse all reviews
            </Link>
            <Link
              href="/transparency"
              className="tap-safe font-medium text-primary-700 hover:text-primary-900 underline-offset-4 hover:underline"
            >
              How we score
            </Link>
          </div>

          {/* Trust badges */}
          <div className="mt-8 flex flex-wrap items-center justify-center gap-6 text-sm text-muted-foreground">
            {reviewCount !== null && (
              <span className="flex items-center gap-1.5">
                <span className="inline-block size-2 rounded-full bg-secondary-400" aria-hidden="true" />
                {reviewCountLabel(reviewCount)}
              </span>
            )}
            <span className="flex items-center gap-1.5">
              <span className="inline-block size-2 rounded-full bg-secondary-400" aria-hidden="true" />
              Independent safety scoring
            </span>
            <span className="flex items-center gap-1.5">
              <span className="inline-block size-2 rounded-full bg-secondary-400" aria-hidden="true" />
              Recall data from CPSC
            </span>
          </div>
        </div>
      </section>

      {/* Founder identity strip — quiet trust signal, below the fold-defining hero */}
      <div className="-mt-4 mb-4">
        <FounderStrip />
      </div>

      {/* Gift guides by age. The home page had no link to any gift guide, so a
          gift shopper landing here had to find them from the footer. */}
      <section
        aria-labelledby="gift-strip-heading"
        className="pt-10 mx-auto w-full max-w-7xl px-4 md:px-6 lg:px-8"
      >
        <div className="flex items-baseline justify-between mb-6">
          <h2
            id="gift-strip-heading"
            className="text-2xl font-semibold text-foreground"
          >
            {giftHeading}
          </h2>
          <Link
            href="/gift-guides"
            className="tap-safe text-sm font-medium text-primary-600 hover:text-primary-700"
          >
            All gift guides →
          </Link>
        </div>
        <ul className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
          {giftGuides.map((guide) => (
            <li key={guide.slug} className="row-span-2 grid grid-rows-subgrid gap-2">
              <Link
                href={`/gift-guides/${guide.slug}`}
                className="group flex h-full flex-col items-center gap-2 rounded-xl border border-border bg-card p-5 text-center hover:shadow-md hover:border-primary-200 transition-all"
              >
                <span aria-hidden="true" className="text-3xl leading-none">
                  {guide.emoji}
                </span>
                <span className="text-sm font-semibold text-foreground group-hover:text-primary-600 transition-colors">
                  {guide.title}
                </span>
              </Link>
              <StripListLinks
                lists={christmasListsForGiftGuide(guide.slug, listTitles ?? [])}
              />
            </li>
          ))}
        </ul>
      </section>

      {/* Featured Toy Reviews */}
      <section className="py-16 mx-auto max-w-7xl px-4 md:px-6 lg:px-8">
        <div className="flex items-baseline justify-between mb-8">
          <h2 className="text-2xl font-semibold text-foreground">
            Highest-Scoring Toys
          </h2>
          <Link
            href="/reviews"
            className="tap-safe text-sm font-medium text-primary-600 hover:text-primary-700"
          >
            View all →
          </Link>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
          {featuredReviews.map((review) => (
            <Link
              key={review._id}
              href={`/reviews/${review.slug.current}`}
              className="group flex h-full flex-col rounded-xl border border-border bg-card p-5 hover:shadow-lg hover:border-primary-200 transition-all duration-200"
            >
              {review.mainImage && (
                /* Uncropped product shot — see the note in /reviews. Asking for
                   400x260 from a square source made Sanity cut the top and
                   bottom off the photo before object-cover cropped it again. */
                <div className="relative w-full aspect-[4/3] mb-4 rounded-lg overflow-hidden bg-white">
                  <Image
                    src={urlForImage(review.mainImage).width(600).url()}
                    alt={review.mainImage.alt || review.productName}
                    fill
                    className="object-contain group-hover:scale-105 transition-transform duration-300"
                    sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                  />
                </div>
              )}
              <h3 className="text-lg font-medium text-card-foreground group-hover:text-primary-600 transition-colors">
                {review.productName}
              </h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Ages: {formatAgeRange(review.ageRange)}
              </p>
              {/* mt-auto so the dials line up across the row regardless of how
                  many lines the product name takes. */}
              <div className="mt-auto flex items-center gap-5 pt-4">
                <ScoreBadge score={review.safetyScore} label="Safety" size="sm" />
                <ScoreBadge score={review.developmentScore} label="Development" size="sm" />
              </div>
              {review.hasActiveRecall && (
                <span className="mt-3 inline-block">
                  <RecallFlag />
                </span>
              )}
            </Link>
          ))}
        </div>
      </section>

      {/* Browse by Age */}
      <section className="py-16 bg-muted/30">
        <div className="mx-auto max-w-7xl px-4 md:px-6 lg:px-8">
          <h2 className="text-2xl font-semibold text-foreground text-center mb-8">
            Browse by Age
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
            {ageCards.map((card) => {
              const Icon = card.icon;
              return (
                <Link
                  key={card.href}
                  href={card.href}
                  className="flex flex-col items-center gap-2 rounded-xl border border-border bg-card p-6 hover:shadow-md hover:border-primary-200 transition-all text-center group"
                >
                  <div className="size-12 rounded-full bg-primary-50 flex items-center justify-center group-hover:bg-primary-100 transition-colors">
                    <Icon className="size-6 text-primary-600" />
                  </div>
                  <span className="text-sm font-semibold text-foreground">{card.label}</span>
                  <span className="text-xs text-muted-foreground">{card.age}</span>
                </Link>
              );
            })}
          </div>
        </div>
      </section>

      {/* Trust Section — methodology, standards, verified endorsements & testimonials */}
      {/* reviewCount was hard-coded to 50 here, which is what produced the
          "all 50 toys" claim that contradicted the dynamic "132
          parent-researched reviews" figure in the hero. Both now read from the
          same source: getReviewCount(). Passing 0 makes TrustSection fall back
          to "every toy" rather than printing a wrong number. */}
      <TrustSection
        testimonials={testimonials}
        endorsements={endorsements}
        reviewCount={reviewCount ?? 0}
      />

      {/* Latest Safety Articles */}
      <section className="py-16 bg-muted/30">
        <div className="mx-auto max-w-7xl px-4 md:px-6 lg:px-8">
          <div className="flex items-baseline justify-between mb-8">
            <h2 className="text-2xl font-semibold text-foreground">
              Latest Safety Articles
            </h2>
            <Link
              href="/blog"
              className="tap-safe text-sm font-medium text-primary-600 hover:text-primary-700"
            >
              All safety articles →
            </Link>
          </div>
          <ul className="divide-y divide-border bg-card rounded-xl border border-border overflow-hidden">
            {latestArticles.map((article) => (
              <li key={article._id}>
                <Link
                  href={`/blog/${article.slug.current}`}
                  className="group block px-6 py-5 hover:bg-muted/50 transition-colors"
                >
                  <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between gap-1">
                    <h3 className="text-base font-medium text-foreground group-hover:text-primary-600 transition-colors">
                      {article.title}
                    </h3>
                    <time
                      dateTime={article.publishedAt}
                      className="text-sm text-muted-foreground shrink-0"
                    >
                      {formatDate(article.publishedAt)}
                    </time>
                  </div>
                  {article.excerpt && (
                    <p className="mt-1 text-sm text-muted-foreground line-clamp-2">
                      {article.excerpt}
                    </p>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Newsletter Signup */}
      <section className="py-16 mx-auto max-w-7xl px-4 md:px-6 lg:px-8">
        <div className="rounded-2xl bg-gradient-to-br from-secondary-50 to-primary-50 border border-secondary-200/60 p-8 md:p-12 text-center">
          <div className="mx-auto size-14 rounded-full bg-white/80 flex items-center justify-center mb-4 shadow-sm">
            <Shield className="size-7 text-primary-600" />
          </div>
          <h2 className="text-2xl font-semibold text-foreground">
            {NEWSLETTER_HEADING}
          </h2>
          <p className="mt-2 text-muted-foreground max-w-xl mx-auto">
            {NEWSLETTER_PITCH}
          </p>
          <div className="mt-6">
            <NewsletterForm variant="hero" />
          </div>
        </div>
      </section>
    </div>
  );
}
