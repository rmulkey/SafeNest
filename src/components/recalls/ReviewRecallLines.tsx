import Link from "next/link";
import { recallSearchStatement } from "@/lib/content/evidence";
import {
  recallMatchOnFile,
  type PastRecall,
  type PendingRecallRef,
} from "@/lib/recalls/search-window";

/** A reviewed toy and its stored recall state (RECALL_STATE_PROJECTION). */
export interface RecallLineReview {
  _id: string;
  productName: string;
  slug: { current: string } | string;
  hasActiveRecall?: boolean | null;
  recallCheckedAt?: string | null;
  recallSearchFrom?: string | null;
  recallSearchTo?: string | null;
  pendingRecalls?: PendingRecallRef[] | null;
  pastRecalls?: PastRecall[] | null;
}

function slugOf(review: RecallLineReview): string {
  return typeof review.slug === "string" ? review.slug : review.slug.current;
}

/**
 * Each reviewed toy's dated recall line, linked to its review.
 *
 * The sentence is recallSearchStatement, called the same way as on the pick
 * card and the review page, so an article can name toys next to a recall story
 * without ever typing a recall sentence into content. The product name links
 * to the review; the sentence is plain text.
 */
export function ReviewRecallLines({
  reviews,
  className = "",
}: {
  reviews: RecallLineReview[];
  className?: string;
}) {
  const listed = reviews.filter((r) => r && typeof r.productName === "string" && slugOf(r));
  if (listed.length === 0) return null;
  return (
    <ul
      data-review-recall-lines
      className={`my-5 ml-5 list-disc space-y-2 text-foreground/80 marker:text-primary-400 ${className}`}
    >
      {listed.map((r) => (
        <li key={r._id} className="leading-relaxed">
          <Link
            href={`/reviews/${slugOf(r)}`}
            className="font-medium text-primary-600 underline underline-offset-2 hover:text-primary-700"
          >
            {r.productName}
          </Link>
          :{" "}
          <span data-recall-line>{recallSearchStatement(r, recallMatchOnFile(r))}</span>
        </li>
      ))}
    </ul>
  );
}
