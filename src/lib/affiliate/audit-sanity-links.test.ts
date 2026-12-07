import { describe, it, expect, vi } from "vitest";
import {
  isSearchUrl,
  isDirectProductUrl,
  buildSearchFallback,
  probeUrl,
  auditReviewLinks,
  type ReviewWithLinks,
} from "./audit-sanity-links";
import { amazonProductUrl, PLACEHOLDER_ASIN } from "./hand-verified";

/** Build a fake fetch returning a given status/body. */
function fakeFetch(status: number, body = "") {
  return vi.fn(async () =>
    new Response(body, { status, headers: { "content-type": "text/html" } })
  ) as unknown as typeof fetch;
}

const review = (over: Partial<ReviewWithLinks> = {}): ReviewWithLinks => ({
  _id: "review-1",
  productName: "Skip Hop Cloud Activity Gym",
  brand: "Skip Hop",
  slug: "skip-hop-activity-gym",
  affiliateLinks: [
    { _key: "amazon-direct", partnerId: "amazon", url: "https://www.amazon.com/dp/B0BS742KZ9" },
  ],
  ...over,
});

describe("URL classification", () => {
  it("detects Amazon search URLs", () => {
    expect(isSearchUrl("https://www.amazon.com/s?k=green+toys")).toBe(true);
    expect(isSearchUrl("https://www.amazon.com/dp/B01ABCDEFG")).toBe(false);
  });

  it("detects direct product URLs", () => {
    expect(isDirectProductUrl("https://www.amazon.com/dp/B0BS742KZ9")).toBe(true);
    expect(isDirectProductUrl("https://www.amazon.com/gp/product/B0BS742KZ9")).toBe(true);
    expect(isDirectProductUrl("https://www.amazon.com/s?k=toy")).toBe(false);
  });
});

describe("buildSearchFallback", () => {
  it("prefixes the brand when the name doesn't already include it", () => {
    expect(buildSearchFallback("Hape", "Rainbow Bead Abacus")).toBe(
      "https://www.amazon.com/s?k=Hape%20Rainbow%20Bead%20Abacus"
    );
  });

  it("does not duplicate a brand already present in the name", () => {
    expect(buildSearchFallback("Hape", "Hape Rainbow Bead Abacus")).toBe(
      "https://www.amazon.com/s?k=Hape%20Rainbow%20Bead%20Abacus"
    );
  });

  it("never produces a /dp/ link", () => {
    expect(buildSearchFallback("Brand", "Product")).not.toContain("/dp/");
  });

  it("omits the affiliate tag (appended at render time)", () => {
    expect(buildSearchFallback("Brand", "Product")).not.toContain("tag=");
  });
});

describe("probeUrl", () => {
  it("reports ok for a healthy page", async () => {
    const r = await probeUrl("https://x.test/a", fakeFetch(200, "<h1>Great Toy</h1>"));
    expect(r.verdict).toBe("ok");
  });

  it("reports dead on a hard 404", async () => {
    const r = await probeUrl("https://x.test/a", fakeFetch(404));
    expect(r.verdict).toBe("dead");
    expect(r.httpStatus).toBe(404);
  });

  it("detects Amazon's soft 404 served with status 200", async () => {
    const r = await probeUrl(
      "https://x.test/a",
      fakeFetch(200, "Sorry! We couldn't find that page")
    );
    expect(r.verdict).toBe("dead");
    expect(r.note).toMatch(/soft 404/);
  });

  it("treats bot-blocking as inconclusive, never dead", async () => {
    for (const status of [503, 429, 403]) {
      const r = await probeUrl("https://x.test/a", fakeFetch(status));
      expect(r.verdict).toBe("inconclusive");
    }
  });

  it("treats a captcha/bot wall body as inconclusive", async () => {
    const r = await probeUrl(
      "https://x.test/a",
      fakeFetch(200, "To discuss automated access contact api-services-support@amazon.com")
    );
    expect(r.verdict).toBe("inconclusive");
  });

  it("treats a network failure as inconclusive, never dead", async () => {
    const boom = vi.fn(async () => {
      throw new Error("ECONNRESET");
    }) as unknown as typeof fetch;
    const r = await probeUrl("https://x.test/a", boom);
    expect(r.verdict).toBe("inconclusive");
    expect(r.httpStatus).toBeNull();
  });
});

describe("auditReviewLinks", () => {
  it("skips search URLs without any network call", async () => {
    const spy = fakeFetch(200);
    const summary = await auditReviewLinks(
      [
        review({
          affiliateLinks: [{ url: "https://www.amazon.com/s?k=hape+abacus" }],
        }),
      ],
      { fetchImpl: spy, delayMs: 0 }
    );
    expect(summary.skipped).toBe(1);
    expect(summary.checked).toBe(1);
    expect(spy).not.toHaveBeenCalled();
  });

  it("flags a dead direct link and suggests a search fallback", async () => {
    const summary = await auditReviewLinks([review()], {
      fetchImpl: fakeFetch(404),
      delayMs: 0,
    });
    expect(summary.dead).toBe(1);
    expect(summary.results[0].suggestedUrl).toBe(
      "https://www.amazon.com/s?k=Skip%20Hop%20Cloud%20Activity%20Gym"
    );
  });

  it("does NOT write anything when autoFix is off (default)", async () => {
    const applyFix = vi.fn();
    const summary = await auditReviewLinks([review()], {
      fetchImpl: fakeFetch(404),
      delayMs: 0,
      applyFix,
    });
    expect(applyFix).not.toHaveBeenCalled();
    expect(summary.fixed).toBe(0);
  });

  it("rewrites a dead direct link to the search fallback when autoFix is on", async () => {
    const applyFix = vi.fn();
    const summary = await auditReviewLinks([review()], {
      fetchImpl: fakeFetch(404),
      delayMs: 0,
      autoFix: true,
      applyFix,
    });
    expect(applyFix).toHaveBeenCalledTimes(1);
    const [, links] = applyFix.mock.calls[0];
    expect((links as Array<{ url: string }>)[0].url).toBe(
      "https://www.amazon.com/s?k=Skip%20Hop%20Cloud%20Activity%20Gym"
    );
    expect(summary.fixed).toBe(1);
  });

  it("preserves other link fields when rewriting the url", async () => {
    const applyFix = vi.fn();
    await auditReviewLinks([review()], {
      fetchImpl: fakeFetch(404),
      delayMs: 0,
      autoFix: true,
      applyFix,
    });
    const [, links] = applyFix.mock.calls[0];
    const link = (links as Array<Record<string, unknown>>)[0];
    expect(link._key).toBe("amazon-direct");
    expect(link.partnerId).toBe("amazon");
  });

  it("never rewrites a link on an inconclusive result", async () => {
    const applyFix = vi.fn();
    const summary = await auditReviewLinks([review()], {
      fetchImpl: fakeFetch(503),
      delayMs: 0,
      autoFix: true,
      applyFix,
      // This test is about the no-rewrite guarantee, not the retry schedule.
      // Left at the default it sits through the real backoff and times out.
      probeAttempts: 1,
    });
    expect(applyFix).not.toHaveBeenCalled();
    expect(summary.inconclusive).toBe(1);
    expect(summary.dead).toBe(0);
  });

  it("retries while inconclusive and keeps a verdict that arrives late", async () => {
    // Amazon throttles under sustained crawling, and throttling worsens with
    // volume, so a second full run does not help: 22 inconclusive became 37 and
    // only 4 of 30 dead links were fixed. Backoff has to converge within one run.
    let call = 0;
    const flaky = (async () => {
      call += 1;
      if (call < 3) return { status: 503, text: async () => "" } as unknown as Response;
      return {
        status: 200,
        text: async () => "<div>Currently unavailable.</div>",
      } as unknown as Response;
    }) as unknown as typeof fetch;

    const summary = await auditReviewLinks([review()], {
      fetchImpl: flaky,
      delayMs: 0,
      probeAttempts: 3,
      probeBackoffMs: 1,
    });
    expect(call).toBe(3);
    expect(summary.dead).toBe(1);
    expect(summary.inconclusive).toBe(0);
  });

  it("gives up after the configured attempts rather than looping", async () => {
    let call = 0;
    const alwaysBlocked = (async () => {
      call += 1;
      return { status: 503, text: async () => "" } as unknown as Response;
    }) as unknown as typeof fetch;

    const summary = await auditReviewLinks([review()], {
      fetchImpl: alwaysBlocked,
      delayMs: 0,
      probeAttempts: 3,
      probeBackoffMs: 1,
    });
    expect(call).toBe(3);
    expect(summary.inconclusive).toBe(1);
  });

  it("leaves healthy links untouched", async () => {
    const applyFix = vi.fn();
    const summary = await auditReviewLinks([review()], {
      fetchImpl: fakeFetch(200, "<h1>Product</h1>"),
      delayMs: 0,
      autoFix: true,
      applyFix,
    });
    expect(applyFix).not.toHaveBeenCalled();
    expect(summary.ok).toBe(1);
  });

  it("handles reviews with no links without throwing", async () => {
    const summary = await auditReviewLinks(
      [review({ affiliateLinks: [] }), review({ affiliateLinks: undefined })],
      { fetchImpl: fakeFetch(200), delayMs: 0 }
    );
    expect(summary.checked).toBe(0);
  });

  it("summarises counts across many reviews", async () => {
    const summary = await auditReviewLinks(
      [
        review({ _id: "a", affiliateLinks: [{ url: "https://www.amazon.com/s?k=x" }] }),
        review({ _id: "b" }),
      ],
      { fetchImpl: fakeFetch(404), delayMs: 0 }
    );
    expect(summary.checked).toBe(2);
    expect(summary.skipped).toBe(1);
    expect(summary.dead).toBe(1);
  });
  it("never fetches or rewrites a hand-verified link, even with autoFix on", async () => {
    // Amazon's IP License excludes robots, so a page a person checked is
    // never probed, and a fetch answer can never overwrite their check.
    const spy = fakeFetch(404);
    const applyFix = vi.fn();
    const summary = await auditReviewLinks(
      [
        review({
          affiliateLinks: [
            {
              _key: "amazon",
              partnerId: "amazon",
              url: amazonProductUrl(PLACEHOLDER_ASIN),
              verifiedBy: "Owner",
              verifiedAt: "2026-12-07",
            },
          ],
        }),
      ],
      { fetchImpl: spy, delayMs: 0, autoFix: true, applyFix }
    );
    expect(spy).not.toHaveBeenCalled();
    expect(applyFix).not.toHaveBeenCalled();
    expect(summary.results[0].verdict).toBe("skipped");
    expect(summary.fixed).toBe(0);
  });
});

/**
 * Regression tests for the unavailable-product blind spot.
 *
 * QA on 2026-08-26 found 30 of the 44 direct /dp/{ASIN} links on the site were
 * dead, while this module's own weekly cron reported them healthy. Amazon serves
 * an unavailable product with HTTP 200, a complete page, no bot wall and none of
 * the not-found wording, so probeUrl returned "ok".
 * scripts/verify-direct-links.mjs had been checking for "currently unavailable"
 * all along, which is why the two disagreed.
 */
describe("probeUrl — unavailable products (200 with no buy affordance)", () => {
  function res(body: string, status = 200) {
    return async () =>
      ({
        status,
        text: async () => body,
      }) as unknown as Response;
  }

  it("calls a currently-unavailable product dead", async () => {
    const r = await probeUrl(
      "https://www.amazon.com/dp/B00FZEURMC",
      res("<span id=productTitle>Tegu Blocks</span><div>Currently unavailable.</div>")
    );
    expect(r.verdict).toBe("dead");
    expect(r.note).toMatch(/unavailable/i);
  });

  it("calls 'no longer available for purchase' dead", async () => {
    const r = await probeUrl(
      "https://www.amazon.com/dp/B0053X62GK",
      res("<div>This item is no longer available for purchase.</div>")
    );
    expect(r.verdict).toBe("dead");
  });

  it("does not treat a buy affordance as evidence the item is buyable", async () => {
    // A guard requiring the absence of "add to cart" was tried and removed:
    // measured against the real pages, Amazon ships that string on unavailable
    // listings too (B00FZEURMC and B0053X62GK both carry it), so the guard
    // suppressed every detection and all 44 links reported ok.
    const r = await probeUrl(
      "https://www.amazon.com/dp/B00FZEURMC",
      res(
        "<span id=productTitle>Tegu Blocks</span>" +
          "<div>Currently unavailable.</div>" +
          "<span>Add to Cart</span><span>Buy Now</span>"
      )
    );
    expect(r.verdict).toBe("dead");
  });

  it("still treats a real not-found page as dead, with the 404 note", async () => {
    const r = await probeUrl(
      "https://www.amazon.com/dp/BADASIN000",
      res("<h1>Looking for something?</h1>")
    );
    expect(r.verdict).toBe("dead");
    expect(r.note).toMatch(/404/);
  });

  it("does not mistake a bot wall for an unavailable product", async () => {
    const r = await probeUrl(
      "https://www.amazon.com/dp/B000BNCA4K",
      res("Enter the characters you see below. currently unavailable")
    );
    expect(r.verdict).toBe("inconclusive");
  });

  it("keeps an ordinary healthy page ok", async () => {
    const r = await probeUrl(
      "https://www.amazon.com/dp/B000BNCA4K",
      res("<span id=productTitle>Green Toys Stacking Cups</span><span>Add to Cart</span>")
    );
    expect(r.verdict).toBe("ok");
  });
});
