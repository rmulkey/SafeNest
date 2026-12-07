/**
 * Which CPSC records a review's recall search covered, and which part of that
 * window a "no matching recall" sentence may claim.
 *
 * WHY THIS EXISTS
 * The review page used to say "No matching CPSC recall was located as of
 * 2026-12-07" while the nightly sync had only searched recalls published in the
 * previous 180 days. "As of" reads as "anywhere in CPSC's records up to this
 * date", which nobody had checked. The sync now records the window it searched
 * on the review (`recallSearchFrom` / `recallSearchTo`, written in the same patch
 * as `recallCheckedAt`), and the sentence states that window.
 *
 * Reviews stamped before those fields existed are read with the window the cron
 * that stamped them actually searched: `[date(recallCheckedAt) - 180 days,
 * date(recallCheckedAt)]`.
 *
 * A pending match candidate is an unresolved lead, so a "no match" sentence must
 * not cover its recall date. `claimableSearchWindow` narrows the window to the
 * most recent run of days that holds no pending candidate's recall date.
 *
 * Pure, with no runtime imports and no `@/` alias, because plain Node scripts
 * import it (via `node --import tsx`).
 */

/** How far back a routine (nightly) sync looks. */
export const DEFAULT_LOOKBACK_DAYS = 180;

/**
 * Start of a full-history search. The earliest record the CPSC recall API
 * returned is dated 1973-06-08 (measured 2026-12-07), so this covers all of it.
 */
export const FULL_HISTORY_START = "1973-01-01";

/** An inclusive range of CPSC recall dates, as `YYYY-MM-DD` strings. */
export interface SearchWindow {
  from: string;
  to: string;
}

/** An unresolved (`status == "pending"`) match candidate, as the page reads it. */
export interface PendingRecallRef {
  recallNumber?: string | null;
  /** The candidate's own copy of CPSC's recall date. */
  recallDate?: string | null;
  /** The stored `recallAlert.recallDate` for the same recall number. */
  alertDate?: string | null;
  /** When the candidate was queued; later than the recall, so it only narrows. */
  detectedAt?: string | null;
}

/** An owner-confirmed (`status == "confirmed"`) match candidate. */
export interface PastRecall {
  recallNumber: string;
  recallDate?: string | null;
  recallTitle?: string | null;
  officialNoticeUrl?: string | null;
  /** CPSC's Description field, verbatim. */
  cpscDescription?: string | null;
}

/** The recall-search state stored on (or projected from) a review. */
export interface StoredRecallSearch {
  recallCheckedAt?: string | null;
  recallSearchFrom?: string | null;
  recallSearchTo?: string | null;
  pendingRecalls?: PendingRecallRef[] | null;
}

const DAY_MS = 86_400_000;

/** True for a real calendar date written as `YYYY-MM-DD`. */
function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const t = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === value;
}

/** `YYYY-MM-DD` plus `days` (negative to go back), in UTC. */
function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS)
    .toISOString()
    .slice(0, 10);
}

/** The UTC calendar date of a timestamp, or null when it does not parse. */
function utcDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10);
}

/** The stored window, when both ends are valid dates in order. */
function storedWindow(
  s: Pick<StoredRecallSearch, "recallSearchFrom" | "recallSearchTo"> | null | undefined
): SearchWindow | null {
  const from = s?.recallSearchFrom;
  const to = s?.recallSearchTo;
  return isIsoDate(from) && isIsoDate(to) && from <= to ? { from, to } : null;
}

/**
 * The window to store after a clean run that searched `run`.
 *
 * A stored window that touches or overlaps the run (ends no earlier than the day
 * before the run starts) and starts earlier is extended, so a nightly
 * `[today - 180, today]` keeps an earlier full-history start. Anything else is
 * replaced by the run: a gap means the days in it were never searched.
 */
export function nextSearchWindow(
  prev: Pick<StoredRecallSearch, "recallSearchFrom" | "recallSearchTo"> | null | undefined,
  run: SearchWindow
): SearchWindow {
  const stored = storedWindow(prev);
  if (stored && stored.to >= addDays(run.from, -1) && stored.from < run.from) {
    return { from: stored.from, to: stored.to > run.to ? stored.to : run.to };
  }
  return run;
}

/**
 * The window the last recorded search covered, or null when none is recorded.
 *
 * Legacy reviews (no stored pair) read `[date(recallCheckedAt) - 180 days,
 * date(recallCheckedAt)]`, which is what the cron that wrote every existing
 * `recallCheckedAt` searched.
 */
export function recordedSearchWindow(
  s: StoredRecallSearch | null | undefined
): SearchWindow | null {
  const stored = storedWindow(s);
  if (stored) return stored;
  const checked = utcDate(s?.recallCheckedAt);
  if (!checked) return null;
  return { from: addDays(checked, -DEFAULT_LOOKBACK_DAYS), to: checked };
}

/**
 * The recall date a pending candidate stands for: its own `recallDate`, else the
 * stored alert's date, else the day it was detected.
 */
export function pendingRecallDate(p: PendingRecallRef): string | null {
  if (isIsoDate(p.recallDate)) return p.recallDate;
  if (isIsoDate(p.alertDate)) return p.alertDate;
  const detected = p.detectedAt?.slice(0, 10);
  return isIsoDate(detected) ? detected : null;
}

/**
 * The part of the recorded window a "no matching recall" sentence may claim:
 * the most recent run of days holding no pending candidate's recall date.
 *
 * With no pending candidates that is the whole window. Pending dates outside the
 * window are ignored. Returns null when every day from `to` back to `from` holds
 * a pending date, or when no search is recorded.
 */
export function claimableSearchWindow(
  s: StoredRecallSearch | null | undefined
): SearchWindow | null {
  const window = recordedSearchWindow(s);
  if (!window) return null;
  const dates = [
    ...new Set(
      (s?.pendingRecalls ?? [])
        .map(pendingRecallDate)
        .filter(
          (d): d is string => d !== null && d >= window.from && d <= window.to
        )
    ),
  ].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
  let end = window.to;
  for (const d of dates) {
    if (d === end) {
      end = addDays(d, -1);
    } else {
      return { from: addDays(d, 1), to: end };
    }
  }
  return window.from <= end ? { from: window.from, to: end } : null;
}

/** A matching recall is on file: the active flag, or an owner-confirmed match. */
export function recallMatchOnFile(review: {
  hasActiveRecall?: boolean | null;
  pastRecalls?: readonly PastRecall[] | null;
}): boolean {
  return Boolean(review.hasActiveRecall) || (review.pastRecalls?.length ?? 0) > 0;
}

/**
 * GROQ projection fields for a review's recall state. Valid at the top level of
 * a toyReview query and inside a `review->{…}` dereference, where `^._id` is the
 * dereferenced review (verified read-only against production, 2026-12-07).
 */
export const RECALL_STATE_PROJECTION = `recallCheckedAt, recallSearchFrom, recallSearchTo,
"pendingRecalls": *[_type == "recallMatchCandidate" && status == "pending" && review._ref == ^._id]{ recallNumber, recallDate, detectedAt, "alertDate": *[_type == "recallAlert" && cpscRecallNumber == ^.recallNumber][0].recallDate },
"pastRecalls": *[_type == "recallMatchCandidate" && status == "confirmed" && review._ref == ^._id] | order(recallDate desc){ recallNumber, recallDate, recallTitle, officialNoticeUrl, cpscDescription }`;
