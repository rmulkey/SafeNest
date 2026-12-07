import { describe, it, expect, vi } from "vitest";
import type { SanityClient } from "@sanity/client";
import { searchFullHistory } from "../full-history";
import { SYNC_STATUS_DOC_ID } from "../sync";
import { FULL_HISTORY_START } from "../search-window";
import { TEETHING_TOY_RECALL, DRESSER_RECALL } from "./fixtures";

const NOW = new Date("2026-12-07T12:00:00Z");
const TODAY = "2026-12-07";

type Review = {
  _id: string;
  productName: string;
  brand?: string;
  slug?: string;
  recallSearchFrom?: string;
};

type Op = {
  kind: "createIfNotExists" | "createOrReplace" | "create" | "set" | "setIfMissing";
  id: string;
  data: Record<string, unknown>;
  tx: string;
};

/**
 * Fake Sanity client. Transactions buffer their mutations and record them only
 * on commit, so `ops` is in commit order and each op carries its transaction id.
 */
function makeClient(
  reviews: Review[],
  {
    existing = [] as Array<{ _id: string; status: string }>,
    fullCoverageCount = 0,
  } = {}
) {
  const ops: Op[] = [];
  let txCount = 0;
  const direct = vi.fn(async (doc: Record<string, unknown>) => doc);
  const client = {
    fetch: vi.fn(async (q: string) => {
      if (q.startsWith("count(")) return fullCoverageCount;
      if (q.includes("recallMatchCandidate")) return existing;
      if (q.includes("toyReview")) return reviews;
      return null;
    }),
    createOrReplace: direct,
    createIfNotExists: direct,
    create: direct,
    patch: vi.fn(() => {
      throw new Error("single-document patch used");
    }),
    transaction: vi.fn(() => {
      const buffered: Array<Omit<Op, "tx">> = [];
      const doc = (kind: Op["kind"]) => (d: Record<string, unknown>) => {
        buffered.push({ kind, id: String(d._id), data: d });
        return tx;
      };
      const tx = {
        createIfNotExists: doc("createIfNotExists"),
        createOrReplace: doc("createOrReplace"),
        create: doc("create"),
        patch: (
          id: string,
          p: { set?: Record<string, unknown>; setIfMissing?: Record<string, unknown> }
        ) => {
          if (p.set) buffered.push({ kind: "set", id, data: p.set });
          if (p.setIfMissing) buffered.push({ kind: "setIfMissing", id, data: p.setIfMissing });
          return tx;
        },
        commit: async () => {
          const transactionId = `tx-${++txCount}`;
          for (const b of buffered) ops.push({ ...b, tx: transactionId });
          return { transactionId, documentIds: [], results: [] };
        },
      };
      return tx;
    }),
  };
  return { client: client as unknown as SanityClient, raw: client, ops, direct };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

// Every 365-day window returns the same payload; normalizeBatch collapses the
// repeats into one record per recall number.
const okFetch = (body: unknown) =>
  vi.fn(async () => jsonResponse(body)) as unknown as typeof fetch;

const SILI: Review = {
  _id: "review-sili",
  productName: "Sili Factory Pull String Teething Toy SF-1180",
  brand: "Sili Factory",
  slug: "sili",
};

describe("searchFullHistory", () => {
  it("queues a matcher-confirmed hit as pending and never flags the review", async () => {
    const { client, ops } = makeClient([SILI]);
    const out = await searchFullHistory(client, {
      dryRun: false,
      now: NOW,
      fetchImpl: okFetch([TEETHING_TOY_RECALL]),
    });

    expect(out.ok).toBe(true);
    expect(out.window).toEqual({ from: FULL_HISTORY_START, to: TODAY });
    expect(out.details[0].matcherConfidence).toBe("confirmed");
    expect(out.counts.byTier.B).toBe(1);

    const created = ops.filter((o) => o.kind === "createIfNotExists");
    expect(created).toHaveLength(1);
    expect(created[0].data).toMatchObject({
      _id: "recall-candidate-26-701-review-sili",
      _type: "recallMatchCandidate",
      status: "pending",
      source: "full-history-search",
      recallDate: "2026-07-23",
    });
    expect(ops.some((o) => "hasActiveRecall" in o.data)).toBe(false);
    expect(ops.find((o) => o.kind === "set")).toMatchObject({
      id: "review-sili",
      data: {
        recallCheckedAt: NOW.toISOString(),
        recallSearchFrom: FULL_HISTORY_START,
        recallSearchTo: TODAY,
      },
    });
  });

  it("writes no recallAlert document and no sync status", async () => {
    const { client, ops, direct } = makeClient([SILI]);
    await searchFullHistory(client, {
      dryRun: false,
      now: NOW,
      fetchImpl: okFetch([TEETHING_TOY_RECALL, DRESSER_RECALL]),
    });
    expect(direct).not.toHaveBeenCalled();
    expect(ops.some((o) => o.data._type === "recallAlert")).toBe(false);
    expect(ops.some((o) => o.id === SYNC_STATUS_DOC_ID)).toBe(false);
    expect(ops.every((o) => o.kind !== "createOrReplace" && o.kind !== "create")).toBe(true);
  });

  it("commits every candidate transaction before the first review patch", async () => {
    // 60 brand-only hits span two candidate chunks (50 per transaction), and the
    // existing candidate adds a setIfMissing patch.
    const reviews = Array.from({ length: 60 }, (_, i) => ({
      _id: `review-${i}`,
      productName: `Toy ${i}`,
      brand: "Aojieni Silicone Co., Ltd.",
    }));
    const { client, ops } = makeClient(reviews, {
      existing: [{ _id: "recall-candidate-26-701-review-0", status: "dismissed" }],
    });
    const out = await searchFullHistory(client, {
      dryRun: false,
      now: NOW,
      fetchImpl: okFetch([TEETHING_TOY_RECALL]),
    });

    expect(out.ok).toBe(true);
    expect(out.createdIds).toHaveLength(59);
    expect(out.patchedIds).toEqual(["recall-candidate-26-701-review-0"]);
    expect(out.counts.byExistingStatus).toEqual({ new: 59, dismissed: 1 });
    // The existing candidate keeps its status and only gains missing fields.
    const patched = ops.find((o) => o.kind === "setIfMissing")!;
    expect(patched.data).not.toHaveProperty("status");
    expect(patched.data).toHaveProperty("recallDate", "2026-07-23");

    const firstReview = ops.findIndex((o) => o.kind === "set");
    const lastCandidate = ops.findLastIndex((o) => o.kind !== "set");
    expect(firstReview).toBeGreaterThan(lastCandidate);
    const candidateTx = new Set(ops.slice(0, firstReview).map((o) => o.tx));
    const reviewTx = new Set(ops.slice(firstReview).map((o) => o.tx));
    expect(candidateTx.size).toBe(2);
    expect([...reviewTx].some((t) => candidateTx.has(t))).toBe(false);
    expect(out.transactionIds).toEqual(["tx-1", "tx-2", "tx-3", "tx-4"]);
    expect(out.reviewIds).toHaveLength(60);
  });

  it("writes nothing when a fetch window failed", async () => {
    const { client, ops, raw } = makeClient([SILI]);
    const out = await searchFullHistory(client, {
      dryRun: false,
      now: NOW,
      fetchImpl: vi.fn().mockResolvedValue(jsonResponse({}, 500)) as unknown as typeof fetch,
      sleepImpl: async () => {},
    });
    expect(out.ok).toBe(false);
    expect(out.failedWindows.length).toBeGreaterThan(0);
    expect(raw.transaction).not.toHaveBeenCalled();
    expect(ops).toEqual([]);
  });

  it("scope 'uncovered' does not fetch until a review has full-history coverage", async () => {
    const fetchImpl = okFetch([TEETHING_TOY_RECALL]);
    const { client, ops } = makeClient([SILI], { fullCoverageCount: 0 });
    const out = await searchFullHistory(client, {
      scope: "uncovered",
      dryRun: false,
      now: NOW,
      fetchImpl,
    });
    expect(out.ok).toBe(true);
    expect(out.skipped).toMatch(/no review has a full-history window/);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(ops).toEqual([]);
  });

  it("scope 'uncovered' searches only reviews without a full-history start", async () => {
    const covered = { ...SILI, _id: "review-covered", recallSearchFrom: FULL_HISTORY_START };
    const { client, ops } = makeClient([covered, SILI], { fullCoverageCount: 1 });
    const out = await searchFullHistory(client, {
      scope: "uncovered",
      dryRun: false,
      now: NOW,
      fetchImpl: okFetch([TEETHING_TOY_RECALL]),
    });
    expect(out.ok).toBe(true);
    expect(out.reviewsSearched).toBe(1);
    expect(new Set(ops.map((o) => o.id))).toEqual(
      new Set(["recall-candidate-26-701-review-sili", "review-sili"])
    );
  });

  it("queues an extra lead the matcher misses as a panel lead", async () => {
    const oball: Review = { _id: "review-oball", productName: "Oball Classic Ball", brand: "Oball (Kids II)" };
    const { client, ops } = makeClient([oball]);
    const reason = "Named for human review.";
    const out = await searchFullHistory(client, {
      dryRun: false,
      now: NOW,
      // The dresser recall fails the child-product filter; leads skip it.
      fetchImpl: okFetch([DRESSER_RECALL]),
      extraLeads: [{ recallNumber: "26-703", reviewId: "review-oball", reason }],
    });

    expect(out.ok).toBe(true);
    expect(out.extraLeads).toEqual([
      expect.objectContaining({ resolved: true, foundByMatcher: false }),
    ]);
    expect(out.counts.byTier.A).toBe(1);
    const created = ops.filter((o) => o.kind === "createIfNotExists");
    expect(created).toHaveLength(1);
    expect(created[0].data).toMatchObject({
      _id: "recall-candidate-26-703-review-oball",
      status: "pending",
      source: "panel-lead",
      matchEvidence: [reason],
      matchScore: 0,
    });
  });

  it("fails before writing when an extra lead does not resolve", async () => {
    const { client, ops, raw } = makeClient([SILI]);
    const out = await searchFullHistory(client, {
      dryRun: false,
      now: NOW,
      fetchImpl: okFetch([TEETHING_TOY_RECALL]),
      extraLeads: [{ recallNumber: "99-999", reviewId: "review-sili", reason: "x" }],
    });
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/99-999/);
    expect(raw.transaction).not.toHaveBeenCalled();
    expect(ops).toEqual([]);
  });

  it("writes nothing on a dry run but reports what it would write", async () => {
    const { client, ops, raw } = makeClient([SILI]);
    const out = await searchFullHistory(client, {
      now: NOW,
      fetchImpl: okFetch([TEETHING_TOY_RECALL]),
    });
    expect(out.dryRun).toBe(true);
    expect(out.ok).toBe(true);
    expect(out.createdIds).toEqual(["recall-candidate-26-701-review-sili"]);
    expect(out.details[0].cpsc.Description).toMatch(/pull string teething toys/);
    expect(raw.transaction).not.toHaveBeenCalled();
    expect(ops).toEqual([]);
  });
});
