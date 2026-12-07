import { NextRequest } from "next/server";
import { sanityWriteClient } from "@/lib/sanity/client";
import { syncRecalls } from "@/lib/recalls/sync";
import { searchFullHistory } from "@/lib/recalls/full-history";

/**
 * GET /api/cron/sync-recalls
 *
 * Daily synchronisation with the official CPSC recall database
 * (https://www.saferproducts.gov/RestWebServices/Recall).
 *
 * Before this existed the site claimed recalls were "monitored daily" while no
 * ingestion code existed at all and the public page showed a single stale entry.
 * The claim is now backed by a real job, and the recalls page renders the actual
 * last-successful-sync time so a broken job is visible rather than hidden.
 *
 * Behaviour:
 *  - Idempotent: recalls are keyed on the CPSC recall number.
 *  - Partial fetches are recorded as FAILED, so freshness never overstates.
 *  - Only high-confidence matches are attached to a review; weaker signals become
 *    recallMatchCandidate documents for human adjudication.
 *  - Full-history top-up: after a clean, non-dry sync, reviews whose recall
 *    search does not yet start at the full-history start (new reviews) are
 *    searched against every CPSC record since then. Every hit becomes a pending
 *    recallMatchCandidate; it writes no recallAlert, no sync status and no
 *    hasActiveRecall (src/lib/recalls/full-history.ts). It does nothing until at
 *    least one review has a full-history window, so it never runs the first
 *    full search itself. The response carries it as `fullHistoryTopUp`, and
 *    either part failing returns 500.
 *
 * Query params (all optional):
 *   ?dryRun=1        preview without writing (the top-up is skipped)
 *   ?lookbackDays=N  override history window
 *   ?all=1           include non-child-product recalls
 *
 * Protected by CRON_SECRET.
 */
export const maxDuration = 300;

export async function GET(request: NextRequest) {
  const authHeader = request.headers.get("authorization");
  const cronSecret = process.env.CRON_SECRET;

  if (!cronSecret || authHeader !== `Bearer ${cronSecret}`) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!process.env.SANITY_API_TOKEN) {
    return Response.json(
      { error: "SANITY_API_TOKEN not configured" },
      { status: 500 }
    );
  }

  const url = new URL(request.url);
  const dryRun = url.searchParams.get("dryRun") === "1";
  const all = url.searchParams.get("all") === "1";
  const lookbackParam = Number(url.searchParams.get("lookbackDays"));

  const outcome = await syncRecalls(sanityWriteClient, {
    dryRun,
    childProductsOnly: !all,
    ...(Number.isFinite(lookbackParam) && lookbackParam > 0
      ? { lookbackDays: lookbackParam }
      : {}),
  });

  // Log loudly on failure so the platform's log alerting can catch a silently
  // broken schedule.
  if (!outcome.ok) {
    console.error(
      `[cron/sync-recalls] FAILED ${JSON.stringify({
        error: outcome.error,
        failedWindows: outcome.failedWindows,
      })}`
    );
  } else {
    console.log(`[cron/sync-recalls] ${JSON.stringify(outcome)}`);
  }

  const topUp =
    outcome.ok && !dryRun
      ? await searchFullHistory(sanityWriteClient, {
          scope: "uncovered",
          dryRun: false,
        })
      : null;
  // The per-candidate details are for the owner's side-by-side, not the log.
  const fullHistoryTopUp = topUp ? { ...topUp, details: undefined } : null;
  if (topUp && !topUp.ok) {
    console.error(
      `[cron/sync-recalls] FULL-HISTORY TOP-UP FAILED ${JSON.stringify({
        error: topUp.error,
        failedWindows: topUp.failedWindows,
      })}`
    );
  } else if (topUp) {
    console.log(
      `[cron/sync-recalls] full-history top-up ${JSON.stringify(fullHistoryTopUp)}`
    );
  }

  const ok = outcome.ok && (topUp?.ok ?? true);
  return Response.json(
    { ...outcome, fullHistoryTopUp },
    { status: ok ? 200 : 500 }
  );
}
