import type { ReactNode } from "react";
import { RecallFlag } from "@/components/recalls/RecallFlag";
import { formatAgeRange } from "@/lib/content/format-age";
import { numberWord } from "@/lib/content/number-words";

export interface GlanceItem {
  /** The id of the pick card or list item this row jumps to. */
  anchorId: string;
  productName: string;
  ageRange?: { minMonths: number; maxMonths: number } | null;
  safetyScore?: number | null;
  hasActiveRecall?: boolean | null;
}

/**
 * "The seven at a glance": every pick on one screen, each a jump link to its
 * card. Built from the same records as the cards, so the age and score cannot
 * disagree with them; nothing is typed by hand. The rows carry no buy buttons
 * (expert panel idea 4(a)): the disclosure sits after this box, directly before
 * the first buy button.
 */
export function PicksAtAGlance({
  items,
  footer,
}: {
  items: GlanceItem[];
  footer?: ReactNode;
}) {
  if (items.length === 0) return null;
  return (
    <section
      aria-labelledby="picks-at-a-glance-heading"
      className="my-8 rounded-xl border border-border bg-muted/40 p-5"
    >
      <h2
        id="picks-at-a-glance-heading"
        className="text-xl font-semibold tracking-tight text-foreground"
      >
        {`The ${numberWord(items.length)} at a glance`}
      </h2>
      <ol className="mt-3 ml-5 list-decimal space-y-2 text-sm leading-relaxed text-foreground/80 marker:text-primary-500">
        {items.map((item) => (
          <li key={item.anchorId}>
            <a
              href={`#${item.anchorId}`}
              className="font-medium text-primary-700 underline underline-offset-2 hover:text-primary-900"
            >
              {item.productName}
            </a>
            {item.ageRange &&
              ` · Ages ${formatAgeRange(item.ageRange.minMonths, item.ageRange.maxMonths)} (manufacturer)`}
            {typeof item.safetyScore === "number" &&
              ` · Editorial safety score ${item.safetyScore}/100`}
            {item.hasActiveRecall && (
              <>
                {" "}
                <RecallFlag />
              </>
            )}
          </li>
        ))}
      </ol>
      {footer && <div className="mt-4 border-t border-border pt-4">{footer}</div>}
    </section>
  );
}
