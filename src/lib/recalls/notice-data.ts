/**
 * The /recalls/data page's dataset (expert panel idea 8): the CPSC recall
 * notices our sync stored, joined with their CPSC records, plus the hazard
 * classification beside them. Pure: everything is computed from the two
 * committed JSON files, so the page, the CSV and the chart always agree and
 * never move between monthly editions.
 *
 * The snapshot is written by scripts/export-cpsc-notice-snapshot.mjs and
 * checked by scripts/audit-cpsc-data.mjs.
 */
import snapshotJson from "../../data/cpsc-notices/2026-12.json";
import classificationJson from "../../data/cpsc-notices/2026-12.classification.json";
import { HAZARD_CATEGORIES, hazardCategoryLabel } from "./hazard-categories";

export const NOTICE_EDITION = "2026-12";
export const DATA_PAGE_PATH = "/recalls/data";
export const DATA_PAGE_TITLE = "CPSC Recall Notice Data: Monthly Counts and Hazards";
export const CSV_PATH = `${DATA_PAGE_PATH}/cpsc-notices.csv`;
export const CHART_PATH = `${DATA_PAGE_PATH}/monthly-chart.png`;
export const CSV_FILENAME = `safenest-cpsc-notices-${NOTICE_EDITION}.csv`;
export const CHART_FILENAME = `safenest-cpsc-notices-by-month-${NOTICE_EDITION}.png`;
/** Licence for the chart, the CSV and the classification (not for CPSC's text). */
export const DATA_LICENSE = {
  name: "CC BY 4.0",
  url: "https://creativecommons.org/licenses/by/4.0/",
  credit: "SafeNest Toys (safenesttoys.com)",
} as const;

export interface SnapshotNotice {
  recallNumber: string;
  recallDate: string;
  affectedProduct: string | null;
  storedHazards: string[];
  isResolved: boolean;
  officialNoticeUrl: string | null;
  affectedReviews: string[];
  cpscTitle: string | null;
  cpscUrl: string | null;
  cpscRecallDate: string | null;
  cpscHazards: string[];
  titleHazardMismatch: boolean | null;
}

export interface NoticeSnapshot {
  edition: string;
  exportedAt: string;
  sanityQuery: string;
  cpscFetchedAt: string;
  cpscApi: string;
  cpscNoticesInWindow: number;
  notices: SnapshotNotice[];
}

export interface ClassificationRow {
  primary: string;
  alsoNamed: string[];
  basis: "title" | "title+hazard" | "notice-page";
  flag: boolean;
  flagReason?: string;
}

export interface NoticeClassification {
  edition: string;
  method: string;
  classifiedAt: string;
  rows: Record<string, ClassificationRow>;
}

const snapshot = snapshotJson as unknown as NoticeSnapshot;
const classification = classificationJson as unknown as NoticeClassification;

export function noticeSnapshot(): NoticeSnapshot {
  return snapshot;
}

export function noticeClassification(): NoticeClassification {
  return classification;
}

/** Recall dates, ascending. */
function sortedDates(): string[] {
  return snapshot.notices.map((n) => n.recallDate).sort();
}

export function noticeScope() {
  const dates = sortedDates();
  return {
    first: dates[0],
    last: dates[dates.length - 1],
    count: snapshot.notices.length,
    exportedAt: snapshot.exportedAt,
    exportedDate: snapshot.exportedAt.slice(0, 10),
    cpscFetchedAt: snapshot.cpscFetchedAt,
    cpscNoticesInWindow: snapshot.cpscNoticesInWindow,
    cpscApi: snapshot.cpscApi,
    classifiedAt: classification.classifiedAt,
  };
}

/** Every month from the first notice's to the last notice's, in order. */
function monthsBetween(first: string, last: string): string[] {
  const out: string[] = [];
  let [y, m] = first.slice(0, 7).split("-").map(Number);
  const [ly, lm] = last.slice(0, 7).split("-").map(Number);
  while (y < ly || (y === ly && m <= lm)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

function lastDayOfMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0");
}

export interface MonthlyCount {
  month: string;
  count: number;
  /** "from DD" or "to DD" when the data covers only part of the month. */
  partial: string | null;
}

/** Notices per month of CPSC recall date. The first and last months can be partial. */
export function monthlyCounts(): MonthlyCount[] {
  const { first, last } = noticeScope();
  const counts = new Map<string, number>();
  for (const n of snapshot.notices) {
    const month = n.recallDate.slice(0, 7);
    counts.set(month, (counts.get(month) ?? 0) + 1);
  }
  const months = monthsBetween(first, last);
  return months.map((month) => {
    let partial: string | null = null;
    if (month === first.slice(0, 7) && first.slice(8) !== "01") partial = `from ${first.slice(8)}`;
    if (month === last.slice(0, 7) && last.slice(8) !== lastDayOfMonth(month)) {
      partial = partial ? `${partial} to ${last.slice(8)}` : `to ${last.slice(8)}`;
    }
    return { month, count: counts.get(month) ?? 0, partial };
  });
}

/** "2026-03" -> "March 2026". */
export function monthLabel(month: string, style: "long" | "short" = "long"): string {
  const [y, m] = month.split("-").map(Number);
  const name = new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", {
    month: style,
    timeZone: "UTC",
  });
  return `${name} ${y}`;
}

export interface CategoryCount {
  id: string;
  label: string;
  definition: string;
  count: number;
  /** Notices that name this hazard anywhere in the title (primary or also named). */
  namedCount: number;
}

/**
 * Notices per primary hazard, in HAZARD_CATEGORIES order. A category no notice
 * names at all is omitted; one named only as a second hazard stays, with a
 * primary count of 0, so the "named anywhere" column is complete.
 */
export function categoryCounts(): CategoryCount[] {
  const rows = Object.values(classification.rows);
  return HAZARD_CATEGORIES.map((c) => ({
    id: c.id,
    label: c.label,
    definition: c.definition,
    count: rows.filter((r) => r.primary === c.id).length,
    namedCount: rows.filter((r) => r.primary === c.id || r.alsoNamed.includes(c.id)).length,
  })).filter((c) => c.count > 0 || c.namedCount > 0);
}

export interface NoticeRow {
  recallNumber: string;
  recallDate: string;
  cpscTitle: string | null;
  cpscUrl: string | null;
  primary: string;
  primaryLabel: string;
  alsoNamed: string[];
  basis: ClassificationRow["basis"];
  flagged: boolean;
  flagReason: string | null;
  titleHazardMismatch: boolean;
  affectedReviews: string[];
}

function toRow(n: SnapshotNotice): NoticeRow {
  const c = classification.rows[n.recallNumber];
  return {
    recallNumber: n.recallNumber,
    recallDate: n.recallDate,
    cpscTitle: n.cpscTitle,
    cpscUrl: n.cpscUrl,
    primary: c.primary,
    primaryLabel: hazardCategoryLabel(c.primary),
    alsoNamed: c.alsoNamed,
    basis: c.basis,
    flagged: c.flag,
    flagReason: c.flagReason ?? null,
    titleHazardMismatch: Boolean(n.titleHazardMismatch),
    affectedReviews: n.affectedReviews ?? [],
  };
}

/** Every notice, newest first (ties by recall number, descending). */
export function noticeRows(): NoticeRow[] {
  return snapshot.notices
    .map(toRow)
    .sort(
      (a, b) =>
        b.recallDate.localeCompare(a.recallDate) || b.recallNumber.localeCompare(a.recallNumber)
    );
}

export function flaggedRows(): NoticeRow[] {
  return noticeRows().filter((r) => r.flagged);
}

/** Notices whose recall date falls in [from, to] (inclusive ISO dates). */
export function countInRange(from: string, to: string): number {
  return snapshot.notices.filter((n) => n.recallDate >= from && n.recallDate <= to).length;
}

/** Notices naming more than one hazard category in the title. */
export function multiHazardCount(): number {
  return Object.values(classification.rows).filter((r) => r.alsoNamed.length > 0).length;
}

/** Notices where CPSC's title and hazard text describe different products or hazards. */
export function titleHazardMismatchCount(): number {
  return snapshot.notices.filter((n) => n.titleHazardMismatch).length;
}

/**
 * Stored hazard texts that differ from CPSC's current text, and how many of
 * those differ only in whitespace (CPSC's text uses no-break spaces the sync
 * normalizes).
 */
export function storedHazardDifferences(): { total: number; whitespaceOnly: number } {
  const ws = (t: string) => t.replace(/[\s\u00a0\u202f\u2009\u200b]+/g, " ").trim();
  let total = 0;
  let whitespaceOnly = 0;
  for (const n of snapshot.notices) {
    if (n.cpscTitle === null) continue;
    const a = n.storedHazards.join(" | ");
    const b = n.cpscHazards.join(" | ");
    if (a === b) continue;
    total += 1;
    if (ws(a) === ws(b)) whitespaceOnly += 1;
  }
  return { total, whitespaceOnly };
}

export const CSV_HEADER =
  "recall_number,recall_date,cpsc_title,notice_url,primary_hazard,also_named,classification_basis,flagged,flag_reason";

/** RFC 4180 field: always quoted, inner quotes doubled. */
function csvField(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

/**
 * The CSV download: one row per notice, newest first, every field quoted
 * (RFC 4180), "\n" line endings, no byte-order mark. CPSC titles are verbatim.
 */
export function buildNoticesCsv(): string {
  const lines = [CSV_HEADER];
  for (const r of noticeRows()) {
    lines.push(
      [
        r.recallNumber,
        r.recallDate,
        r.cpscTitle ?? "",
        r.cpscUrl ?? "",
        r.primary,
        r.alsoNamed.join(";"),
        r.basis,
        r.flagged ? "yes" : "no",
        r.flagReason ?? "",
      ]
        .map(csvField)
        .join(",")
    );
  }
  return lines.join("\n") + "\n";
}
