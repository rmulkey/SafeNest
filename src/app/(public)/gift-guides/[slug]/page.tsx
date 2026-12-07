import { notFound } from "next/navigation";
import type { Metadata } from "next";
import Link from "next/link";
import Image from "next/image";
import { ShieldCheck } from "lucide-react";
import { sanityClient, urlForImage } from "@/lib/sanity/client";
import { christmasListTitlesQuery } from "@/lib/sanity/queries";
import {
  GIFT_GUIDES,
  GIFT_GUIDE_SELECTION_NOTE,
  getGiftGuideBySlug,
  getGiftGuideProducts,
} from "@/lib/seo/gift-guides";
import { generateOpenGraphMeta } from "@/components/seo/OpenGraphMeta";
import { SITE_URL } from "@/lib/seo/site-config";
import { BuyButton } from "@/components/affiliate/BuyButton";
import { AwardBadge, computeAwards } from "@/components/reviews/AwardBadge";
import { JsonLd } from "@/components/seo/JsonLd";
import { RecallFlag } from "@/components/recalls/RecallFlag";
import { AffiliateDisclosure } from "@/components/affiliate/AffiliateDisclosure";
import { EmptyState } from "@/components/ui/EmptyState";
import { PicksAtAGlance } from "@/components/content/PicksAtAGlance";
import { ListChips } from "@/components/content/ListChips";
import { pickAnchorId } from "@/components/content/ReviewPickCard";
import { ChristmasListsLine } from "@/components/gifts/ChristmasListLinks";
import {
  CHRISTMAS_LISTS,
  CHRISTMAS_LIST_SLUGS,
  christmasListsForGiftGuide,
  type StoredList,
} from "@/lib/seo/christmas-lists";

const AMAZON_TAG = "safeneststore-20";

interface GiftGuidePageProps {
  params: Promise<{ slug: string }>;
}

/** Pre-render every gift guide at build time. */
export function generateStaticParams() {
  return GIFT_GUIDES.map((g) => ({ slug: g.slug }));
}

export async function generateMetadata({
  params,
}: GiftGuidePageProps): Promise<Metadata> {
  const { slug } = await params;
  const guide = getGiftGuideBySlug(slug);

  if (!guide) {
    return { title: "Gift Guide Not Found" };
  }

  return {
    title: `${guide.title} (2026) | SafeNest Toys`,
    description: guide.description,
    alternates: { canonical: `${SITE_URL}/gift-guides/${slug}` },
    ...generateOpenGraphMeta({
      title: `${guide.title} (2026) | SafeNest Toys`,
      description: guide.description,
      url: `${SITE_URL}/gift-guides/${slug}`,
      useRouteImage: true,
    }),
  };
}

export default async function GiftGuideDetailPage({
  params,
}: GiftGuidePageProps) {
  const { slug } = await params;
  const guide = getGiftGuideBySlug(slug);

  if (!guide) {
    notFound();
  }

  const products = await getGiftGuideProducts(guide);
  const awards = computeAwards(products);
  // The age guides (2, 3 and 4 to 6) link that age's Christmas lists, in season
  // only. Checked per request, so the links leave the HTML when it closes.
  const christmasLists = CHRISTMAS_LISTS.some((l) => l.giftGuideSlug === guide.slug)
    ? christmasListsForGiftGuide(
        guide.slug,
        await sanityClient.fetch<StoredList[]>(christmasListTitlesQuery, {
          slugs: CHRISTMAS_LIST_SLUGS,
        }),
        new Date()
      )
    : [];

  // ItemList structured data — helps this gift guide qualify for rich results.
  const itemListJsonLd = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: guide.title,
    description: guide.description,
    numberOfItems: products.length,
    itemListElement: products.map((p, i) => ({
      "@type": "ListItem",
      position: i + 1,
      url: `${SITE_URL}/reviews/${p.slug.current}`,
      name: p.productName,
    })),
  };

  return (
    <div className="mx-auto max-w-4xl px-4 py-10">
      <JsonLd data={itemListJsonLd} />

      {/* Breadcrumb */}
      <nav className="mb-6 text-sm text-muted-foreground" aria-label="Breadcrumb">
        <Link href="/gift-guides" className="hover:text-foreground">
          Gift Guides
        </Link>
        <span className="mx-2" aria-hidden="true">
          /
        </span>
        <span className="text-foreground">{guide.title}</span>
      </nav>

      <header className="mb-8">
        <span className="text-4xl" aria-hidden="true">
          {guide.emoji}
        </span>
        <h1 className="mt-3 text-3xl md:text-4xl font-bold tracking-tight text-foreground">
          {guide.title}
        </h1>
        <p className="mt-3 text-muted-foreground max-w-2xl">{guide.intro}</p>
        <ChristmasListsLine lists={christmasLists} className="mt-3 max-w-2xl" />

        <div className="mt-4 flex max-w-2xl items-start gap-2 text-sm text-primary-700">
          <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{GIFT_GUIDE_SELECTION_NOTE}</span>
        </div>
      </header>

      {products.length > 0 && (
        <PicksAtAGlance
          items={products.map((product) => ({
            anchorId: pickAnchorId(product.slug.current),
            productName: product.productName,
            ageRange: product.ageRange,
            safetyScore: product.safetyScore,
            hasActiveRecall: product.hasActiveRecall,
          }))}
          footer={
            <ListChips
              ariaLabel="Gift guides by age"
              lead="Other gift guides:"
              currentHref={`/gift-guides/${guide.slug}`}
              items={GIFT_GUIDES.map((g) => ({ href: `/gift-guides/${g.slug}`, label: g.title }))}
            />
          }
        />
      )}

      {/* Directly before the first buy button; the glance box above holds none. */}
      {products.length > 0 && <AffiliateDisclosure className="mb-4" />}
      {products.length === 0 ? (
        <EmptyState
          title="No picks in this guide yet"
          body="We're still working through this one. Everything we have written up is on the reviews page."
          action={{ href: "/reviews", label: "Browse the reviews" }}
        />
      ) : (
        <ol className="space-y-5">
          {products.map((product, index) => {
            const award = awards[product._id];
            const link = product.affiliateLinks?.[0];
            return (
              <li
                key={product._id}
                id={pickAnchorId(product.slug.current)}
                className="flex scroll-mt-24 flex-col gap-4 rounded-2xl border border-border bg-card p-5 shadow-sm transition-shadow hover:shadow-md sm:flex-row"
              >
                {/* Rank + image */}
                <div className="flex shrink-0 items-start gap-4">
                  <span
                    className="flex size-8 items-center justify-center rounded-full bg-primary-100 text-sm font-bold text-primary-700"
                    aria-hidden="true"
                  >
                    {index + 1}
                  </span>
                  <div className="relative size-28 overflow-hidden rounded-lg bg-muted">
                    {product.mainImage ? (
                      <Image
                        src={urlForImage(product.mainImage)
                          .width(224)
                          .height(224)
                          .url()}
                        alt={product.mainImage.alt || product.productName}
                        fill
                        className="object-cover"
                        sizes="112px"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-3xl">
                        🧸
                      </div>
                    )}
                  </div>
                </div>

                {/* Details */}
                <div className="flex min-w-0 flex-1 flex-col">
                  {award && (
                    <AwardBadge variant={award} size="sm" className="mb-1 self-start whitespace-nowrap" />
                  )}
                  <Link
                    href={`/reviews/${product.slug.current}`}
                    className="group"
                  >
                    <h2 className="text-lg font-semibold text-foreground group-hover:text-primary-600 transition-colors">
                      {product.productName}
                    </h2>
                  </Link>
                  <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm text-muted-foreground">
                    <div className="flex items-center gap-1.5">
                      <dt>Safety</dt>
                      <dd className="font-semibold text-foreground">
                        {product.safetyScore}/100
                      </dd>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <dt>Development</dt>
                      <dd className="font-semibold text-foreground">
                        {product.developmentScore}/100
                      </dd>
                    </div>
                  </dl>
                  {product.hasActiveRecall && (
                    <p className="mt-2">
                      <RecallFlag detail="see the review before buying" />
                    </p>
                  )}

                  <div className="mt-auto flex flex-wrap items-center gap-3 pt-4">
                    {link && (
                      <BuyButton
                        url={link.url}
                        tag={link.tag || AMAZON_TAG}
                        size="sm"
                        productId={product.slug.current}
                      />
                    )}
                    <Link
                      href={`/reviews/${product.slug.current}`}
                      className="text-sm font-medium text-primary-600 hover:text-primary-700"
                    >
                      Read full review →
                    </Link>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}

      {/* Related guides */}
      <section className="mt-12 border-t border-border pt-8">
        <h2 className="mb-4 text-lg font-semibold text-foreground">
          More gift guides
        </h2>
        <div className="flex flex-wrap gap-3">
          {GIFT_GUIDES.filter((g) => g.slug !== guide.slug).map((g) => (
            <Link
              key={g.slug}
              href={`/gift-guides/${g.slug}`}
              className="inline-flex items-center gap-1.5 rounded-full border border-border px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted"
            >
              <span aria-hidden="true">{g.emoji}</span>
              {g.title}
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
