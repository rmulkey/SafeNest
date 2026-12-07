import { describe, it, expect } from "vitest";
import {
  DEFAULT_LOOKBACK_DAYS,
  FULL_HISTORY_START,
  nextSearchWindow,
  recordedSearchWindow,
  pendingRecallDate,
  claimableSearchWindow,
  recallMatchOnFile,
} from "../search-window";

const RUN = { from: "2026-06-12", to: "2026-12-09" };

describe("nextSearchWindow", () => {
  it("gives the run window when nothing is stored (legacy review)", () => {
    expect(nextSearchWindow({}, RUN)).toEqual(RUN);
    expect(nextSearchWindow(null, RUN)).toEqual(RUN);
  });

  it("keeps an earlier start when the stored window overlaps the run", () => {
    expect(
      nextSearchWindow(
        { recallSearchFrom: FULL_HISTORY_START, recallSearchTo: "2026-12-07" },
        RUN
      )
    ).toEqual({ from: FULL_HISTORY_START, to: "2026-12-09" });
  });

  it("merges windows that touch (stored ends the day before the run starts)", () => {
    expect(
      nextSearchWindow(
        { recallSearchFrom: "2020-01-01", recallSearchTo: "2026-06-11" },
        RUN
      )
    ).toEqual({ from: "2020-01-01", to: "2026-12-09" });
  });

  it("resets to the run when a gap of unsearched days separates them", () => {
    // Stored ends 2026-06-10; 2026-06-11 was never searched.
    expect(
      nextSearchWindow(
        { recallSearchFrom: "2020-01-01", recallSearchTo: "2026-06-10" },
        RUN
      )
    ).toEqual(RUN);
  });

  it("keeps a later stored end", () => {
    expect(
      nextSearchWindow(
        { recallSearchFrom: "2020-01-01", recallSearchTo: "2026-12-10" },
        RUN
      )
    ).toEqual({ from: "2020-01-01", to: "2026-12-10" });
  });

  it("ignores an invalid or reversed stored window", () => {
    for (const prev of [
      { recallSearchFrom: "not-a-date", recallSearchTo: "2026-12-07" },
      { recallSearchFrom: "2020-01-01" },
      { recallSearchFrom: "2026-12-08", recallSearchTo: "2026-12-07" },
      { recallSearchFrom: "2020-02-30", recallSearchTo: "2026-12-07" },
    ]) {
      expect(nextSearchWindow(prev, RUN)).toEqual(RUN);
    }
  });
});

describe("recordedSearchWindow", () => {
  it("reads a legacy review as the 180-day window the cron searched", () => {
    expect(DEFAULT_LOOKBACK_DAYS).toBe(180);
    expect(
      recordedSearchWindow({ recallCheckedAt: "2026-12-07T05:01:02.899Z" })
    ).toEqual({ from: "2026-06-10", to: "2026-12-07" });
  });

  it("prefers the stored pair", () => {
    expect(
      recordedSearchWindow({
        recallCheckedAt: "2026-12-07T05:01:02.899Z",
        recallSearchFrom: FULL_HISTORY_START,
        recallSearchTo: "2026-12-09",
      })
    ).toEqual({ from: FULL_HISTORY_START, to: "2026-12-09" });
  });

  it("falls back to the legacy reading when the stored pair is unusable", () => {
    expect(
      recordedSearchWindow({
        recallCheckedAt: "2026-12-07T05:01:02.899Z",
        recallSearchFrom: "2026-12-09",
        recallSearchTo: "2026-12-01",
      })
    ).toEqual({ from: "2026-06-10", to: "2026-12-07" });
  });

  it("returns null when no search is recorded", () => {
    for (const s of [
      null,
      undefined,
      {},
      { recallCheckedAt: "" },
      { recallCheckedAt: "not-a-date" },
      { recallSearchFrom: "2020-01-01" },
    ]) {
      expect(recordedSearchWindow(s)).toBeNull();
    }
  });
});

describe("pendingRecallDate", () => {
  it("uses the candidate's recallDate first", () => {
    expect(
      pendingRecallDate({
        recallDate: "2026-09-03",
        alertDate: "2026-09-01",
        detectedAt: "2026-09-10T05:00:00Z",
      })
    ).toBe("2026-09-03");
  });

  it("falls back to the stored alert date, then to detectedAt", () => {
    expect(
      pendingRecallDate({ alertDate: "2026-09-01", detectedAt: "2026-09-10T05:00:00Z" })
    ).toBe("2026-09-01");
    expect(pendingRecallDate({ detectedAt: "2026-09-10T05:00:00Z" })).toBe(
      "2026-09-10"
    );
    expect(pendingRecallDate({})).toBeNull();
  });
});

describe("claimableSearchWindow", () => {
  const FULL = { recallSearchFrom: FULL_HISTORY_START, recallSearchTo: "2026-12-09" };

  it("claims the whole window when nothing is pending", () => {
    expect(claimableSearchWindow(FULL)).toEqual({
      from: FULL_HISTORY_START,
      to: "2026-12-09",
    });
    expect(claimableSearchWindow({ ...FULL, pendingRecalls: [] })).toEqual({
      from: FULL_HISTORY_START,
      to: "2026-12-09",
    });
  });

  it("starts the day after the latest pending recall date", () => {
    expect(
      claimableSearchWindow({
        ...FULL,
        pendingRecalls: [{ recallDate: "2023-02-09" }, { recallDate: "2019-05-01" }],
      })
    ).toEqual({ from: "2023-02-10", to: "2026-12-09" });
  });

  it("steps back from the end when the pending date is the last day", () => {
    expect(
      claimableSearchWindow({
        ...FULL,
        pendingRecalls: [
          { recallDate: "2026-12-09" },
          { recallDate: "2026-12-08" },
          { recallDate: "2026-12-08" },
          { recallDate: "2026-09-17" },
        ],
      })
    ).toEqual({ from: "2026-09-18", to: "2026-12-07" });
  });

  it("ignores pending dates outside the recorded window", () => {
    expect(
      claimableSearchWindow({
        recallCheckedAt: "2026-12-07T05:01:02.899Z",
        pendingRecalls: [{ recallDate: "2026-06-09" }, { recallDate: "2026-12-08" }],
      })
    ).toEqual({ from: "2026-06-10", to: "2026-12-07" });
  });

  it("narrows by the alert date or detectedAt when the candidate has no recallDate", () => {
    expect(
      claimableSearchWindow({
        recallCheckedAt: "2026-12-07T05:01:02.899Z",
        pendingRecalls: [
          { recallNumber: "26-001", alertDate: "2026-09-03" },
          { recallNumber: "26-002", detectedAt: "2026-09-17T05:00:00.000Z" },
        ],
      })
    ).toEqual({ from: "2026-09-18", to: "2026-12-07" });
  });

  it("returns null when every day of the window holds a pending date", () => {
    expect(
      claimableSearchWindow({
        recallSearchFrom: "2026-12-07",
        recallSearchTo: "2026-12-09",
        pendingRecalls: [
          { recallDate: "2026-12-07" },
          { recallDate: "2026-12-08" },
          { recallDate: "2026-12-09" },
        ],
      })
    ).toBeNull();
  });

  it("returns null when no search is recorded", () => {
    expect(claimableSearchWindow(null)).toBeNull();
    expect(claimableSearchWindow({ pendingRecalls: [] })).toBeNull();
  });
});

describe("recallMatchOnFile", () => {
  it("is true for the active flag or an owner-confirmed match", () => {
    expect(recallMatchOnFile({ hasActiveRecall: true })).toBe(true);
    expect(
      recallMatchOnFile({ pastRecalls: [{ recallNumber: "23117" }] })
    ).toBe(true);
    expect(recallMatchOnFile({ hasActiveRecall: false, pastRecalls: [] })).toBe(false);
    expect(recallMatchOnFile({})).toBe(false);
  });
});
