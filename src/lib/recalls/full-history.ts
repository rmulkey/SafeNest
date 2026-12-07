/**
 * Full-history CPSC recall search, feeding the human review queue.
 *
 * WHY THIS EXISTS
 * The nightly sync only fetches recalls published in the last 180 days, so a
 * 2017 recall of a toy still sold today was never compared against the catalog.
 * Toys stay in homes for years and get passed down, and a recall applies to the
 * units it names for as long as they exist. This searches every CPSC record from
 * `FULL_HISTORY_START` to today with the same child-product filter and the same
 * matcher as the nightly run.
 *
 * WHAT IT WRITES, AND WHAT IT NEVER WRITES
 *  - Every hit, including a matcher "confirmed" one, becomes a `pending`
 *    `recallMatchCandidate`. Nothing is marked as matching until a person
 *    decides, so this never writes `hasActiveRecall`, `recallAlert` documents or
 *    `recall-sync-status`, and /recalls is unchanged.
 *  - Existing candidates keep their status: new ids use `createIfNotExists`, and
 *    existing ones only gain the fields they lack (`setIfMissing`).
 *  - Only after every candidate chunk has committed does it record the searched
 *    window on each review. A run that dies in between leaves the pending leads
 *    in place and the old, narrower window on the review, so a page's "no
 *    matching recall" sentence can only ever claim less than was searched.
 *  - Nothing is written on a dry run, or when any fetch window failed.
 *
 * Extra leads are notice-review pairs a person named for review (the 2026-12-07
 * expert panel). The matcher misses some of them (the brand on the review never
 * appears in the notice), so they are queued as `source: "panel-lead"` with the
 * stated reason as their evidence. A lead that does not resolve to a fetched
 * recall and an existing review fails the whole run before anything is written.
 *
 * Relative imports only: plain Node scripts import this through `tsx`.
 */
import type { SanityClient, Transaction } from "@sanity/client";
import {
  fetchCpscRecalls,
  toIsoDate,
  type CpscRawRecall,
  type FetchResult,
} from "./cpsc-client";
import {
  normalizeBatch,
  normalizeRecall,
  isLikelyChildProduct,
} from "./normalize";
import { matchRecalls, type CatalogProduct, type MatchResult } from "./match";
import { buildCandidateDoc, candidateDocId, commitChunked } from "./sync";
import { FULL_HISTORY_START, type SearchWindow } from "./search-window";

/** Days per CPSC request. Full history in 365-day windows is 54 requests. */
const FULL_HISTORY_WINDOW_DAYS = 365;

export type FullHistoryScope = "all" | "uncovered";

/**
 * D8 tiers. A: a named extra lead. B: matcher "confirmed", or brand plus a shared
 * term. C: shared terms only. D: brand only.
 */
export type CandidateTier = "A" | "B" | "C" | "D";

/** A notice-review pair a person named for review. */
export interface ExtraLead {
  recallNumber: string;
  reviewId: string;
  reason: string;
  panelNote?: string;
  reviewSlug?: string;
}

/** The fields of a raw CPSC record the side-by-side quotes. */
export type RawRecord = CpscRawRecall & {
  ProductUPCs?: Array<{ UPC?: string }>;
  Importers?: Array<{ Name?: string }>;
  Distributors?: Array<{ Name?: string }>;
};

interface ReviewRow {
  _id: string;
  productName: string;
  brand?: string;
  slug?: string;
  ageRange?: { minMonths?: number; maxMonths?: number } | null;
  materials?: string[] | null;
  recallSearchFrom?: string | null;
}

export interface CandidateDetail {
  candidateId: string;
  recallNumber: string;
  reviewId: string;
  /** The candidate document's copies: CPSC's title and date as normalised. */
  recallTitle: string;
  recallDate: string;
  officialNoticeUrl: string;
  tier: CandidateTier;
  source: "full-history-search" | "panel-lead";
  matcherConfidence: MatchResult["confidence"] | null;
  matchEvidence: string[];
  matchScore: number;
  /** Status of the candidate already in Sanity, or null when it is new. */
  existingStatus: string | null;
  extraLead: { reason: string; panelNote?: string } | null;
  review: {
    _id: string;
    slug: string | null;
    productName: string;
    brand: string | null;
    ageRange: ReviewRow["ageRange"] | null;
    materials: string[];
  };
  /** From the CPSC record as fetched; only Description is cleaned (normalize.ts). */
  cpsc: {
    RecallNumber: string;
    RecallDate: string | null;
    Title: string | null;
    URL: string | null;
    Description: string | null;
    Products: Array<{ Name?: string; Model?: string; NumberOfUnits?: string }>;
    ProductUPCs: string[];
    Manufacturers: string[];
    Importers: string[];
    Distributors: string[];
    Retailers: string[];
  };
}

export interface FullHistoryTransaction {
  phase: "candidates" | "reviews";
  transactionId: string | undefined;
  createdIds: string[];
  patchedIds: string[];
  reviewIds: string[];
}

export interface FullHistoryOutcome {
  ok: boolean;
  dryRun: boolean;
  scope: FullHistoryScope;
  /** Why the run did nothing, when the `uncovered` gate stopped it. */
  skipped?: string;
  window: SearchWindow;
  fetched: number;
  childRecalls: number;
  earliestRecordDate: string | null;
  reviewsSearched: number;
  candidates: number;
  counts: {
    byTier: Record<CandidateTier, number>;
    /** "new" for candidates not yet in Sanity. */
    byExistingStatus: Record<string, number>;
  };
  extraLeads: Array<{
    recallNumber: string;
    reviewId: string;
    candidateId: string;
    resolved: boolean;
    foundByMatcher: boolean;
    problem?: string;
  }>;
  /** Dry run: what would be written. Write run: what has committed so far. */
  createdIds: string[];
  patchedIds: string[];
  reviewIds: string[];
  transactionIds: string[];
  transactions: FullHistoryTransaction[];
  failedWindows: FetchResult["failedWindows"];
  error?: string;
  details: CandidateDetail[];
}

export interface FullHistoryOptions {
  scope?: FullHistoryScope;
  dryRun?: boolean;
  extraLeads?: readonly ExtraLead[];
  fetchImpl?: typeof fetch;
  now?: Date;
  sleepImpl?: (ms: number) => Promise<void>;
  /** Called after each committed transaction with the outcome so far. */
  onCommit?: (outcome: FullHistoryOutcome) => void | Promise<void>;
}

const REVIEWS_QUERY = `*[_type == "toyReview" && !(_id in path("drafts.**"))]{_id, productName, brand, "slug": slug.current, ageRange, materials, recallSearchFrom}`;
const FULL_COVERAGE_COUNT_QUERY = `count(*[_type == "toyReview" && !(_id in path("drafts.**")) && recallSearchFrom == $start])`;
const CANDIDATE_STATUS_QUERY = `*[_type == "recallMatchCandidate" && !(_id in path("drafts.**"))]{_id, status}`;

function matcherTier(m: MatchResult): CandidateTier {
  if (m.confidence === "confirmed") return "B";
  const brand = m.evidence.some((e) => e.startsWith("Recall names the brand"));
  const terms = m.evidence.some((e) => e.startsWith("Shared distinctive term"));
  if (brand && terms) return "B";
  return terms ? "C" : "D";
}

const nameList = (list: Array<{ Name?: string }> | undefined): string[] =>
  (Array.isArray(list) ? list : [])
    .map((x) => x?.Name)
    .filter((x): x is string => typeof x === "string" && x.trim() !== "");

/**
 * The raw record `normalizeBatch` kept for each recall number: the first one,
 * replaced only by a strictly newer LastPublishDate (falling back to RecallDate).
 */
function rawWinners(raws: readonly CpscRawRecall[]): Map<string, RawRecord> {
  const winners = new Map<string, { raw: RawRecord; stamp: string }>();
  for (const raw of raws) {
    const n = normalizeRecall(raw);
    if (!n) continue;
    const stamp = n.lastPublishDate ?? n.recallDate;
    const prev = winners.get(n.recallNumber);
    if (!prev || stamp > prev.stamp) winners.set(n.recallNumber, { raw, stamp });
  }
  return new Map([...winners].map(([k, v]) => [k, v.raw]));
}

/**
 * The CPSC fields the owner's side-by-side quotes, from one raw record. Values
 * are as fetched; only Description is cleaned, by `normalizeRecall` (HTML
 * entities decoded, whitespace collapsed). Null when the record is unusable.
 */
export function cpscDetailFromRaw(raw: RawRecord): CandidateDetail["cpsc"] | null {
  const recall = normalizeRecall(raw);
  if (!recall) return null;
  return {
    RecallNumber: recall.recallNumber,
    RecallDate: raw.RecallDate ?? null,
    Title: raw.Title ?? null,
    URL: raw.URL ?? null,
    Description: recall.description,
    Products: (Array.isArray(raw.Products) ? raw.Products : []).map((p) => ({
      Name: p?.Name,
      Model: p?.Model,
      NumberOfUnits: p?.NumberOfUnits,
    })),
    ProductUPCs: (Array.isArray(raw.ProductUPCs) ? raw.ProductUPCs : [])
      .map((u) => u?.UPC)
      .filter((u): u is string => typeof u === "string" && u.trim() !== ""),
    Manufacturers: nameList(raw.Manufacturers),
    Importers: nameList(raw.Importers),
    Distributors: nameList(raw.Distributors),
    Retailers: nameList(raw.Retailers),
  };
}

function emptyOutcome(
  scope: FullHistoryScope,
  dryRun: boolean,
  window: SearchWindow
): FullHistoryOutcome {
  return {
    ok: false,
    dryRun,
    scope,
    window,
    fetched: 0,
    childRecalls: 0,
    earliestRecordDate: null,
    reviewsSearched: 0,
    candidates: 0,
    counts: { byTier: { A: 0, B: 0, C: 0, D: 0 }, byExistingStatus: {} },
    extraLeads: [],
    createdIds: [],
    patchedIds: [],
    reviewIds: [],
    transactionIds: [],
    transactions: [],
    failedWindows: [],
    details: [],
  };
}

interface PlannedCandidate {
  doc: ReturnType<typeof buildCandidateDoc>;
  detail: CandidateDetail;
}

/**
 * Search CPSC's full recall history against the catalog (scope "all"), or only
 * against reviews not yet searched that far back (scope "uncovered", the nightly
 * top-up for new reviews).
 *
 * The "uncovered" scope does nothing until at least one review records a
 * full-history window, so the nightly cron cannot run the first full search on
 * its own before the owner's reviewed run.
 *
 * Never throws: the outcome describes what happened.
 */
export async function searchFullHistory(
  client: SanityClient,
  options: FullHistoryOptions = {}
): Promise<FullHistoryOutcome> {
  const {
    scope = "all",
    dryRun = true,
    extraLeads = [],
    fetchImpl = fetch,
    now = new Date(),
    sleepImpl,
    onCommit,
  } = options;
  const window: SearchWindow = { from: FULL_HISTORY_START, to: toIsoDate(now) };
  const out = emptyOutcome(scope, dryRun, window);

  try {
    if (scope === "uncovered") {
      const covered = await client.fetch<number>(FULL_COVERAGE_COUNT_QUERY, {
        start: FULL_HISTORY_START,
      });
      if (!(covered > 0)) {
        out.ok = true;
        out.skipped = `no review has a full-history window from ${FULL_HISTORY_START} yet`;
        return out;
      }
    }

    const reviews = await client.fetch<ReviewRow[]>(REVIEWS_QUERY);
    const inScope =
      scope === "uncovered"
        ? reviews.filter((r) => r.recallSearchFrom !== FULL_HISTORY_START)
        : reviews;
    out.reviewsSearched = inScope.length;
    out.reviewIds = dryRun ? inScope.map((r) => r._id) : [];
    if (scope === "uncovered" && inScope.length === 0) {
      out.ok = true;
      out.skipped = `every review already has a full-history window from ${FULL_HISTORY_START}`;
      return out;
    }

    const fetchRes = await fetchCpscRecalls({
      since: window.from,
      until: window.to,
      windowDays: FULL_HISTORY_WINDOW_DAYS,
      fetchImpl,
      ...(sleepImpl ? { sleepImpl } : {}),
    });
    const { recalls } = normalizeBatch(fetchRes.records);
    const child = recalls.filter(isLikelyChildProduct);
    out.fetched = fetchRes.records.length;
    out.childRecalls = child.length;
    out.earliestRecordDate = recalls.at(-1)?.recallDate ?? null;
    out.failedWindows = fetchRes.failedWindows;

    const recallByNumber = new Map(recalls.map((r) => [r.recallNumber, r]));
    const rawByNumber = rawWinners(fetchRes.records);
    const reviewById = new Map(reviews.map((r) => [r._id, r]));

    const products: CatalogProduct[] = inScope;
    const { confirmed, needsReview } = matchRecalls(products, child);

    const syncedAt = now.toISOString();
    const planned = new Map<string, PlannedCandidate>();
    const plan = (
      match: MatchResult,
      tier: CandidateTier,
      source: CandidateDetail["source"],
      matcherConfidence: CandidateDetail["matcherConfidence"]
    ) => {
      const recall = recallByNumber.get(match.recallNumber)!;
      const review = reviewById.get(match.productId)!;
      const doc = buildCandidateDoc(match, recall, syncedAt, source);
      planned.set(doc._id, {
        doc,
        detail: {
          candidateId: doc._id,
          recallNumber: match.recallNumber,
          reviewId: match.productId,
          recallTitle: recall.title,
          recallDate: recall.recallDate,
          officialNoticeUrl: recall.officialNoticeUrl,
          tier,
          source,
          matcherConfidence,
          matchEvidence: match.evidence,
          matchScore: match.score,
          existingStatus: null,
          extraLead: null,
          review: {
            _id: review._id,
            slug: review.slug ?? null,
            productName: review.productName,
            brand: review.brand ?? null,
            ageRange: review.ageRange ?? null,
            materials: review.materials ?? [],
          },
          cpsc: cpscDetailFromRaw(rawByNumber.get(match.recallNumber)!)!,
        },
      });
    };
    for (const m of [...confirmed, ...needsReview]) {
      plan(m, matcherTier(m), "full-history-search", m.confidence);
    }

    // Extra leads: resolve every one before anything else is decided.
    const leadProblems: string[] = [];
    for (const lead of extraLeads) {
      const id = candidateDocId(lead.recallNumber, lead.reviewId);
      const recall = recallByNumber.get(lead.recallNumber);
      const review = reviewById.get(lead.reviewId);
      const problem = !recall
        ? `recall ${lead.recallNumber} was not in the fetched CPSC records`
        : !review
          ? `review ${lead.reviewId} does not exist`
          : undefined;
      const existing = planned.get(id);
      out.extraLeads.push({
        recallNumber: lead.recallNumber,
        reviewId: lead.reviewId,
        candidateId: id,
        resolved: !problem,
        foundByMatcher: Boolean(existing),
        ...(problem ? { problem } : {}),
      });
      if (problem) {
        leadProblems.push(`extra lead ${lead.recallNumber} -> ${lead.reviewId}: ${problem}`);
        continue;
      }
      if (!existing) {
        plan(
          {
            productId: lead.reviewId,
            productName: review!.productName,
            recallNumber: lead.recallNumber,
            confidence: "needs-review",
            evidence: [lead.reason],
            score: 0,
          },
          "A",
          "panel-lead",
          null
        );
      }
      const p = planned.get(id)!;
      p.detail.tier = "A";
      p.detail.extraLead = {
        reason: lead.reason,
        ...(lead.panelNote ? { panelNote: lead.panelNote } : {}),
      };
    }

    const existingStatus = new Map(
      (
        await client.fetch<Array<{ _id: string; status?: string | null }>>(
          CANDIDATE_STATUS_QUERY
        )
      ).map((c) => [c._id, c.status ?? "unknown"])
    );
    const toCreate: PlannedCandidate[] = [];
    const toPatch: PlannedCandidate[] = [];
    for (const p of planned.values()) {
      const status = existingStatus.get(p.doc._id) ?? null;
      p.detail.existingStatus = status;
      (status === null ? toCreate : toPatch).push(p);
      out.counts.byTier[p.detail.tier]++;
      const key = status ?? "new";
      out.counts.byExistingStatus[key] = (out.counts.byExistingStatus[key] ?? 0) + 1;
    }
    out.candidates = planned.size;
    out.details = [...planned.values()].map((p) => p.detail);

    const problems = [
      ...(fetchRes.failedWindows.length
        ? [`${fetchRes.failedWindows.length} CPSC fetch window(s) failed`]
        : []),
      ...leadProblems,
    ];
    if (problems.length) {
      out.error = problems.join("; ");
      return out;
    }

    if (dryRun) {
      out.createdIds = toCreate.map((p) => p.doc._id);
      out.patchedIds = toPatch.map((p) => p.doc._id);
      out.ok = true;
      return out;
    }

    const record = async (
      phase: FullHistoryTransaction["phase"],
      transactionId: string | undefined,
      t: Omit<FullHistoryTransaction, "phase" | "transactionId">
    ) => {
      out.transactions.push({ phase, transactionId, ...t });
      if (transactionId) out.transactionIds.push(transactionId);
      out.createdIds.push(...t.createdIds);
      out.patchedIds.push(...t.patchedIds);
      out.reviewIds.push(...t.reviewIds);
      await onCommit?.(out);
    };

    // 1. Candidates, all of them, before any review window moves.
    const candidates = [...toCreate, ...toPatch];
    const isNew = new Set(toCreate.map((p) => p.doc._id));
    await commitChunked(
      client,
      candidates,
      (tx: Transaction, p) => {
        if (isNew.has(p.doc._id)) {
          tx.createIfNotExists(p.doc);
          return;
        }
        const { recallDate, cpscDescription, recallTitle, officialNoticeUrl } =
          p.doc as typeof p.doc & { cpscDescription?: string };
        const fields = Object.fromEntries(
          Object.entries({ recallDate, cpscDescription, recallTitle, officialNoticeUrl }).filter(
            ([, v]) => v !== undefined && v !== null
          )
        );
        tx.patch(p.doc._id, { setIfMissing: fields });
      },
      (transactionId, chunk) =>
        record("candidates", transactionId, {
          createdIds: chunk.filter((p) => isNew.has(p.doc._id)).map((p) => p.doc._id),
          patchedIds: chunk.filter((p) => !isNew.has(p.doc._id)).map((p) => p.doc._id),
          reviewIds: [],
        })
    );

    // 2. The searched window, on every review in scope.
    await commitChunked(
      client,
      inScope,
      (tx: Transaction, r) => {
        tx.patch(r._id, {
          set: {
            recallCheckedAt: syncedAt,
            recallSearchFrom: window.from,
            recallSearchTo: window.to,
          },
        });
      },
      (transactionId, chunk) =>
        record("reviews", transactionId, {
          createdIds: [],
          patchedIds: [],
          reviewIds: chunk.map((r) => r._id),
        })
    );

    out.ok = true;
    return out;
  } catch (e) {
    out.ok = false;
    out.error = e instanceof Error ? e.message : "unknown error";
    return out;
  }
}
