import { createElement } from "react";
import Link from "next/link";
import { RecallFlag } from "@/components/recalls/RecallFlag";
import { formatAgeRange } from "@/lib/content/format-age";
import { recallSearchStatement } from "@/lib/content/evidence";
import { categoryIcon } from "@/lib/images/photo-free";
import {
  recallMatchOnFile,
  type PastRecall,
  type PendingRecallRef,
} from "@/lib/recalls/search-window";

export interface PhotoFreeProductCardProps {
  productName: string;
  slug: { current: string };
  ageRange: { minMonths: number; maxMonths: number };
  safetyScore: number;
  category: { title: string; slug: { current: string } } | null;
  hasActiveRecall: boolean;
  /** RECALL_STATE_PROJECTION fields, read by recallSearchStatement. */
  recallCheckedAt?: string | null;
  recallSearchFrom?: string | null;
  recallSearchTo?: string | null;
  pendingRecalls?: PendingRecallRef[] | null;
  pastRecalls?: PastRecall[] | null;
}

/**
 * A product card with no product photo, rendered only when PHOTO_FREE_CARDS is
 * on (see src/lib/images/photo-free.ts). The tile holds a generic category
 * glyph that is decorative and hidden from assistive tech, so nothing here can
 * be read as a picture of the product. It imports no image component.
 */
export function PhotoFreeProductCard({
  productName,
  slug,
  ageRange,
  safetyScore,
  category,
  hasActiveRecall,
  recallCheckedAt,
  recallSearchFrom,
  recallSearchTo,
  pendingRecalls,
  pastRecalls,
}: PhotoFreeProductCardProps) {
  const recallState = {
    hasActiveRecall,
    recallCheckedAt,
    recallSearchFrom,
    recallSearchTo,
    pendingRecalls,
    pastRecalls,
  };
  return (
    <Link
      href={`/reviews/${slug.current}`}
      className="group flex h-full flex-col rounded-xl border border-border bg-card p-5 transition-all duration-200 hover:border-primary-200 hover:shadow-lg"
    >
      <div
        aria-hidden="true"
        className="mb-4 flex aspect-[4/3] w-full items-center justify-center rounded-lg bg-muted"
      >
        {/* createElement, not <Icon />: the icon is looked up per category, and
            the React lint rule forbids JSX components obtained during render. */}
        {createElement(categoryIcon(category?.slug?.current), {
          className: "size-12 text-muted-foreground",
          strokeWidth: 1.5,
        })}
      </div>

      <h2 className="text-lg font-medium text-card-foreground transition-colors group-hover:text-primary-600">
        {productName}
      </h2>

      <p className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <span className="rounded-full border border-border px-2 py-0.5 text-xs">
          Ages {formatAgeRange(ageRange.minMonths, ageRange.maxMonths)} (manufacturer)
        </span>
        {category && <span>{category.title}</span>}
      </p>

      <p className="mt-auto pt-4 text-sm">
        Editorial safety score{" "}
        <span className="font-semibold text-secondary-700">{safetyScore}</span>/100
      </p>

      <p className="mt-2 text-xs text-muted-foreground">
        {recallSearchStatement(recallState, recallMatchOnFile(recallState))}
      </p>

      {hasActiveRecall && (
        <span className="mt-3 inline-block">
          <RecallFlag />
        </span>
      )}
    </Link>
  );
}
