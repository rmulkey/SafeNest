import { CPSC_ATTRIBUTION } from "@/lib/recalls/cpsc-client";
import type { PastRecall } from "@/lib/recalls/search-window";

interface PastRecallNoticeProps {
  /** Owner-confirmed CPSC recalls for this review, newest first. */
  recalls: PastRecall[];
}

/**
 * CPSC recalls the owner confirmed name this product. Rendered directly under
 * the review header, above every buy button.
 *
 * The copy is limited to CPSC's own identifiers and text, quoted verbatim with
 * attribution and a link to the notice. It says nothing about whether the
 * reader's toy is affected: only the official notice can answer that. A field
 * the candidate lacks (one confirmed in Studio before the full-history search
 * filled it in) is left out rather than rendered empty; verify-recall-windows
 * fails such a page.
 */
export function PastRecallNotice({ recalls }: PastRecallNoticeProps) {
  if (recalls.length === 0) return null;
  return (
    <section
      data-past-recall
      aria-labelledby="past-recall-heading"
      className="mb-6 rounded-lg border border-amber-300 bg-amber-50 p-4 text-foreground"
    >
      <h2 id="past-recall-heading" className="text-lg font-semibold text-amber-900">
        Past CPSC recall on file
      </h2>
      {recalls.map((recall) => (
        <div key={recall.recallNumber} className="mt-3 space-y-2 text-sm">
          <p>
            CPSC recall {recall.recallNumber}
            {recall.recallDate && <>, published {recall.recallDate}</>}
            {recall.recallTitle && <>: {recall.recallTitle}</>}
          </p>
          {recall.cpscDescription && (
            <>
              <p>From the CPSC notice:</p>
              <blockquote
                data-quote-source="cpsc"
                cite={recall.officialNoticeUrl ?? undefined}
                className="border-l-2 border-amber-300 pl-3"
              >
                {recall.cpscDescription}
              </blockquote>
            </>
          )}
          <p>
            Source: {CPSC_ATTRIBUTION}.
            {recall.officialNoticeUrl && (
              <>
                {" "}
                <a
                  href={recall.officialNoticeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-primary-600 underline"
                >
                  Read the official CPSC notice
                </a>
                .
              </>
            )}
          </p>
        </div>
      ))}
    </section>
  );
}
