import { describe, it, expect } from "vitest";
import {
  recallSearchStatement,
  certificationClaimLabel,
  certificationHasSource,
  certificationAttributionSentence,
  MANUFACTURER_DOCUMENT_STATUS,
  EVIDENCE_LABELS,
  EVIDENCE_EXPLANATIONS,
  NO_LAB_TESTING_NOTICE,
  SCORE_DISCLAIMER,
  findProhibitedClaims,
} from "./evidence";
import { reviewCountLabel, reviewCountFloor } from "./site-stats";

describe("recallSearchStatement", () => {
  // A legacy review (no stored window) reads as the 180-day window ending on
  // its recallCheckedAt date, which is what the cron that stamped it searched.
  const LEGACY = { recallCheckedAt: "2026-07-28T10:00:00Z" };

  it("states the searched window for a negative result, because a search only covers what it searched", () => {
    expect(recallSearchStatement(LEGACY, false)).toBe(
      "No matching CPSC recall was located in CPSC records published from 2026-01-29 to 2026-07-28."
    );
    expect(
      recallSearchStatement({ recallCheckedAt: "2026-12-07T05:01:02.899Z" }, false)
    ).toBe(
      "No matching CPSC recall was located in CPSC records published from 2026-06-10 to 2026-12-07."
    );
    // A pending candidate's recall date is never covered by a no-match sentence.
    expect(
      recallSearchStatement(
        {
          recallSearchFrom: "1973-01-01",
          recallSearchTo: "2026-12-09",
          pendingRecalls: [{ recallDate: "2023-02-09" }],
        },
        false
      )
    ).toBe(
      "No matching CPSC recall was located in CPSC records published from 2023-02-10 to 2026-12-09."
    );
  });

  it("dates a positive result by the window's end and defers to the official notice", () => {
    const s = recallSearchStatement(LEGACY, true);
    expect(s).toMatch(/matching CPSC recall was located as of 2026-07-28/);
    expect(s).toMatch(/official notice/i);
  });

  it("never implies a check happened when none is recorded", () => {
    for (const v of [
      null,
      undefined,
      {},
      { recallCheckedAt: "" },
      { recallCheckedAt: "not-a-date" },
    ]) {
      for (const matchFound of [false, true]) {
        const s = recallSearchStatement(v, matchFound);
        expect(s).toMatch(/no recall search has been recorded/i);
        expect(s).not.toMatch(/was located/);
      }
    }
  });

  it("makes no unsupported claim in any output", () => {
    const now = { recallCheckedAt: new Date().toISOString() };
    expect(findProhibitedClaims(recallSearchStatement(now, false))).toEqual([]);
    expect(findProhibitedClaims(recallSearchStatement(now, true))).toEqual([]);
    expect(findProhibitedClaims(recallSearchStatement(null, false))).toEqual([]);
  });

  // The meta description has no surrounding product heading, so it names the
  // product inside this sentence. The subject must not weaken what the sentence
  // says: a search ran and found no match, not that the product is not recalled.
  it("names the product without changing what the sentence claims", () => {
    expect(
      recallSearchStatement(LEGACY, false, "Hape Rainbow Bead Abacus")
    ).toBe(
      "No matching CPSC recall was located for Hape Rainbow Bead Abacus in CPSC records published from 2026-01-29 to 2026-07-28."
    );
    const positive = recallSearchStatement(LEGACY, true, "Skwish Rattle");
    expect(positive).toMatch(/^A matching CPSC recall was located for Skwish Rattle as of 2026-07-28\./);
    expect(positive).toMatch(/official notice/i);
  });

  it("leaves no dangling 'for' when the subject is blank", () => {
    for (const subject of [undefined, null, "", "   "]) {
      expect(recallSearchStatement(LEGACY, false, subject)).toBe(
        "No matching CPSC recall was located in CPSC records published from 2026-01-29 to 2026-07-28."
      );
    }
  });
});

describe("certificationClaimLabel", () => {
  it("attributes the claim to the manufacturer rather than asserting compliance", () => {
    expect(certificationClaimLabel("ASTM F963")).toBe(
      "Manufacturer reports compliance with ASTM F963"
    );
  });

  it("never produces a prohibited claim", () => {
    for (const cert of ["ASTM F963", "CPSIA", "EN 71", "CPSC"]) {
      expect(findProhibitedClaims(certificationClaimLabel(cert))).toEqual([]);
    }
  });

  it("does not assert the product is certified safe", () => {
    expect(certificationClaimLabel("CPSIA").toLowerCase()).not.toContain("certified safe");
  });

  // A certificate the brand sent is the brand's statement, never a SafeNest finding.
  it("summarises a manufacturer document as the manufacturer's statement", () => {
    const label = certificationClaimLabel("ASTM F963", MANUFACTURER_DOCUMENT_STATUS);
    expect(MANUFACTURER_DOCUMENT_STATUS).toBe("manufacturer_document");
    expect(label).toBe(
      "ASTM F963 (in a manufacturer document on file with SafeNest; this is the manufacturer's statement, not a SafeNest finding)"
    );
    expect(findProhibitedClaims(label)).toEqual([]);
    expect(certificationHasSource("manufacturer_document")).toBe(true);
    expect(certificationAttributionSentence(["manufacturer_document"])).toMatch(
      /^These are manufacturer or retailer claims/
    );
  });
});

describe("standing disclaimers", () => {
  it("states the absence of laboratory testing explicitly", () => {
    expect(NO_LAB_TESTING_NOTICE).toMatch(/not independently laboratory tested/i);
    expect(findProhibitedClaims(NO_LAB_TESTING_NOTICE)).toEqual([]);
  });

  it("frames the score as editorial, not certification or guarantee", () => {
    expect(SCORE_DISCLAIMER).toMatch(/editorial/i);
    expect(SCORE_DISCLAIMER).toMatch(/not a safety certification/i);
    expect(findProhibitedClaims(SCORE_DISCLAIMER)).toEqual([]);
  });

  it("provides a label and explanation for every evidence source", () => {
    const keys = Object.keys(EVIDENCE_LABELS);
    expect(keys.length).toBeGreaterThan(3);
    for (const k of keys) {
      expect(EVIDENCE_LABELS[k as keyof typeof EVIDENCE_LABELS]).toBeTruthy();
      expect(
        EVIDENCE_EXPLANATIONS[k as keyof typeof EVIDENCE_EXPLANATIONS].length
      ).toBeGreaterThan(20);
    }
  });

  it("marks unverified evidence as unconfirmed rather than reassuring", () => {
    expect(EVIDENCE_EXPLANATIONS["unverified"]).toMatch(/unconfirmed/i);
    expect(EVIDENCE_LABELS["manufacturer-reported"]).toMatch(/manufacturer/i);
  });
});

describe("review count claims", () => {
  it("states the exact count with an accurate method label", () => {
    expect(reviewCountLabel(132)).toBe("132 parent-researched reviews");
  });

  it("never labels reviews as expert", () => {
    expect(findProhibitedClaims(reviewCountLabel(132))).toEqual([]);
    expect(reviewCountLabel(132)).not.toMatch(/expert/i);
  });

  it("floors approximate counts so a claim understates rather than overstates", () => {
    expect(reviewCountFloor(132)).toBe(130);
    expect(reviewCountFloor(139)).toBe(130);
    expect(reviewCountFloor(140)).toBe(140);
  });

  it("does not round tiny catalogs up to a misleading figure", () => {
    expect(reviewCountFloor(7)).toBe(7);
  });
});
