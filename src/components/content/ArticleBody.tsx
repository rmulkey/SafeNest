import type { ReactNode } from "react";
import Link from "next/link";
import Image from "next/image";
import { urlForImage } from "@/lib/sanity/client";
import {
  ReviewPickCard,
  isResolvedReviewPick,
  pickAnchorId,
  type ReviewPickData,
} from "@/components/content/ReviewPickCard";
import { PicksAtAGlance } from "@/components/content/PicksAtAGlance";
import {
  ReviewRecallLines,
  type RecallLineReview,
} from "@/components/recalls/ReviewRecallLines";

export interface PortableMarkDef {
  _type: string;
  _key: string;
  href?: string;
}

export interface PortableSpan {
  _type: string;
  _key: string;
  text: string;
  marks?: string[];
}

export interface PortableBlock {
  _type: string;
  _key: string;
  style?: string;
  listItem?: "bullet" | "number";
  level?: number;
  children?: PortableSpan[];
  markDefs?: PortableMarkDef[];
  // image block fields
  alt?: string;
  asset?: { _ref: string };
  // the image asset's creditLine, projected by blogPostBySlugQuery
  creditLine?: string;
  // reviewPick block field: the dereferenced review, or an unresolved reference
  review?: unknown;
  // reviewRecallLines block field: the dereferenced reviews (nulls if dangling)
  reviews?: unknown;
}

/**
 * Renders the inline spans of a block, honoring strong/em marks and link
 * annotations (markDefs). Link marks render as styled anchors; internal links
 * (same-origin) use next/link for client navigation.
 */
function renderSpans(
  children: PortableSpan[] | undefined,
  markDefs: PortableMarkDef[] | undefined
) {
  if (!children) return null;
  return children.map((span) => {
    const isStrong = span.marks?.includes("strong");
    const isEm = span.marks?.includes("em");
    // A mark that isn't a decorator is a markDef key (e.g. a link annotation).
    const linkDef = span.marks
      ?.map((m) => markDefs?.find((d) => d._key === m && d._type === "link"))
      .find(Boolean);

    let node: React.ReactNode = span.text;
    if (isStrong) node = <strong className="font-semibold text-foreground">{node}</strong>;
    if (isEm) node = <em>{node}</em>;

    if (linkDef?.href) {
      const href = linkDef.href;
      const isInternal = href.startsWith("/");
      // A same-page jump ("#how-we-chose-these-seven") stays in this tab.
      node = href.startsWith("#") ? (
        <a
          href={href}
          className="font-medium text-primary-600 underline underline-offset-2 hover:text-primary-700"
        >
          {node}
        </a>
      ) : isInternal ? (
        <Link
          href={href}
          className="font-medium text-primary-600 underline underline-offset-2 hover:text-primary-700"
        >
          {node}
        </Link>
      ) : (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-primary-600 underline underline-offset-2 hover:text-primary-700"
        >
          {node}
        </a>
      );
    }

    return <span key={span._key}>{node}</span>;
  });
}

/** Plain text of a block's spans. */
function blockText(block: PortableBlock): string {
  return (block.children ?? []).map((c) => c.text ?? "").join("");
}

/** A heading's id: "How we chose these seven" -> "how-we-chose-these-seven". */
export function headingSlug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** True when any span of the block carries a link annotation. */
function hasLinkMark(block: PortableBlock): boolean {
  return (block.children ?? []).some((span) =>
    span.marks?.some((m) => block.markDefs?.some((d) => d._key === m && d._type === "link"))
  );
}

/**
 * Renders Portable Text blocks into styled HTML with proper visual hierarchy.
 * Groups consecutive list items into <ul>/<ol> elements.
 *
 * Pick posts (reviewPick blocks):
 *  - An h3 directly followed by a resolved pick becomes that card's heading
 *    instead of a separate heading above it, so each card has one real heading
 *    holding the stored "1. Name" text.
 *  - A `picksAtAGlance` marker block renders the summary of every resolved
 *    pick, in body order, with `glanceFooter` under it. Editors place the
 *    marker; a body without one has no summary.
 *  - `beforeFirstPick` renders once, directly before the first pick card. The
 *    blog page puts the affiliate disclosure there, so nothing sits between it
 *    and the first buy button.
 *  - Every h2 gets an id from its text, so the body can link to its own
 *    sections.
 *
 * Extracted from the blog post page, which had the only complete implementation.
 * The buying-guide page carried a stub that mapped blocks to bare <h2>/<h3>/<p>
 * and leaned on `prose prose-zinc` for all spacing — but
 * @tailwindcss/typography was never installed, so those classes matched nothing
 * and every guide rendered as one undifferentiated wall of text with headings
 * indistinguishable from body copy. The stub also silently dropped bold, italic,
 * links, lists and inline images.
 */
export function ArticleBody({
  body,
  className = "",
  glanceFooter,
  beforeFirstPick,
}: {
  body: PortableBlock[];
  className?: string;
  /** Rendered under the picks-at-a-glance box. */
  glanceFooter?: ReactNode;
  /** Rendered once, directly before the first pick card. */
  beforeFirstPick?: ReactNode;
}) {
  const elements: React.ReactNode[] = [];
  let listBuffer: PortableBlock[] = [];
  let listType: "bullet" | "number" | null = null;
  const resolvedPick = (b: PortableBlock | undefined): ReviewPickData | null =>
    b?._type === "reviewPick" && isResolvedReviewPick(b.review) ? b.review : null;
  const picks = body.map((b) => resolvedPick(b)).filter((r): r is ReviewPickData => r !== null);
  const headingIds = new Map<string, number>();
  let pickHeading: ReactNode = undefined;
  let firstPickRendered = false;

  const flushList = () => {
    if (listBuffer.length === 0) return;
    const items = listBuffer.map((b) => (
      <li key={b._key} className="leading-relaxed">
        {renderSpans(b.children, b.markDefs)}
      </li>
    ));
    if (listType === "number") {
      elements.push(
        <ol
          key={`ol-${listBuffer[0]._key}`}
          className="my-5 ml-5 list-decimal space-y-2 text-foreground/80 marker:text-primary-500"
        >
          {items}
        </ol>
      );
    } else {
      elements.push(
        <ul
          key={`ul-${listBuffer[0]._key}`}
          className="my-5 ml-5 list-disc space-y-2 text-foreground/80 marker:text-primary-400"
        >
          {items}
        </ul>
      );
    }
    listBuffer = [];
    listType = null;
  };

  for (let i = 0; i < body.length; i++) {
    const block = body[i];
    // Inline image blocks (Portable Text image type).
    if (block._type === "image" && block.asset?._ref) {
      flushList();
      elements.push(
        <figure key={block._key} className="my-8">
          <div className="relative aspect-[4/3] w-full overflow-hidden rounded-xl border border-border bg-muted">
            <Image
              src={urlForImage({ asset: block.asset }).width(800).height(600).url()}
              alt={block.alt || ""}
              fill
              className="object-contain"
              sizes="(max-width: 768px) 100vw, 768px"
            />
          </div>
          {(block.alt || block.creditLine) && (
            <figcaption className="mt-2 text-center text-sm text-muted-foreground">
              {block.alt}
              {block.creditLine && (
                <span className="mt-1 block text-xs">{block.creditLine}</span>
              )}
            </figcaption>
          )}
        </figure>
      );
      continue;
    }

    // Inline product pick. An unresolved reference (a query that does not
    // dereference picks) or a dangling one renders nothing.
    if (block._type === "reviewPick") {
      flushList();
      const review = resolvedPick(block);
      if (review) {
        if (!firstPickRendered && beforeFirstPick) {
          elements.push(<div key={`before-${block._key}`}>{beforeFirstPick}</div>);
        }
        firstPickRendered = true;
        elements.push(
          <ReviewPickCard key={block._key} review={review} heading={pickHeading} />
        );
      }
      pickHeading = undefined;
      continue;
    }
    pickHeading = undefined;

    // Reviewed toys with their dated recall lines. Unresolved or dangling
    // references are dropped; a block with none renders nothing.
    if (block._type === "reviewRecallLines") {
      flushList();
      const reviews = (Array.isArray(block.reviews) ? block.reviews : []).filter(
        (r): r is RecallLineReview => isResolvedReviewPick(r)
      );
      if (reviews.length > 0) {
        elements.push(<ReviewRecallLines key={block._key} reviews={reviews} />);
      }
      continue;
    }

    if (block._type === "picksAtAGlance") {
      flushList();
      if (picks.length > 0) {
        elements.push(
          <PicksAtAGlance
            key={block._key}
            footer={glanceFooter}
            items={picks.map((r) => ({
              anchorId: pickAnchorId(r.slug.current),
              productName: r.productName,
              ageRange: r.ageRange,
              safetyScore: r.safetyScore,
              hasActiveRecall: r.hasActiveRecall,
            }))}
          />
        );
      }
      continue;
    }
    if (block._type !== "block") continue;

    // The card renders this heading itself (see the doc comment). A heading
    // holding a link stays separate, because the card heading is a link.
    if (
      block.style === "h3" &&
      !block.listItem &&
      resolvedPick(body[i + 1]) &&
      !hasLinkMark(block)
    ) {
      flushList();
      pickHeading = renderSpans(block.children, block.markDefs);
      continue;
    }

    if (block.listItem) {
      if (listType && listType !== block.listItem) flushList();
      listType = block.listItem;
      listBuffer.push(block);
      continue;
    }

    flushList();
    const content = renderSpans(block.children, block.markDefs);

    switch (block.style) {
      case "h2": {
        const base = headingSlug(blockText(block));
        const seen = headingIds.get(base) ?? 0;
        headingIds.set(base, seen + 1);
        elements.push(
          <h2
            key={block._key}
            id={base ? (seen ? `${base}-${seen + 1}` : base) : undefined}
            className="mt-12 mb-4 text-2xl font-semibold tracking-tight text-foreground scroll-mt-24"
          >
            {content}
          </h2>
        );
        break;
      }
      case "h3":
        elements.push(
          <h3
            key={block._key}
            className="mt-8 mb-3 text-xl font-semibold tracking-tight text-foreground"
          >
            {content}
          </h3>
        );
        break;
      case "h4":
        elements.push(
          <h4 key={block._key} className="mt-6 mb-2 text-lg font-semibold text-foreground">
            {content}
          </h4>
        );
        break;
      case "blockquote":
        elements.push(
          <blockquote
            key={block._key}
            className="my-6 border-l-4 border-primary-300 bg-primary-50/50 py-3 pl-5 pr-4 text-foreground/80 italic rounded-r-lg"
          >
            {content}
          </blockquote>
        );
        break;
      default:
        elements.push(
          <p key={block._key} className="my-5 text-base leading-7 text-foreground/80">
            {content}
          </p>
        );
    }
  }

  flushList();

  // The first heading carries mt-12, which is unwanted directly under a page
  // header. Callers that need it flush can pass a negative top margin.
  return <div className={`[&>*:first-child]:mt-0 ${className}`}>{elements}</div>;
}
