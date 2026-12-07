/** @vitest-environment jsdom */
import { createElement, type ReactNode } from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, cleanup } from "@testing-library/react";
import {
  amazonProductUrl,
  isHandVerified,
  PLACEHOLDER_ASIN,
  sellerTip,
} from "./hand-verified";

// next/link and the Sanity image builder are not available in jsdom; replace
// them as src/components/reviews/ComparisonTable.test.tsx does.
vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: ReactNode;
  } & Record<string, unknown>) =>
    createElement("a", { href, ...(rest as Record<string, string>) }, children),
}));
vi.mock("@/lib/sanity/client", () => ({
  urlForImage: () => ({
    width: () => ({ height: () => ({ url: () => "https://cdn.sanity.io/test.jpg" }) }),
  }),
}));

// Import after the mocks are registered.
import { ReviewPickCard, type ReviewPickData } from "@/components/content/ReviewPickCard";

afterEach(() => {
  cleanup();
});

describe("isHandVerified", () => {
  it("needs both a name and a YYYY-MM-DD day", () => {
    expect(isHandVerified({ verifiedBy: "Vanessa", verifiedAt: "2026-12-07" })).toBe(true);
    expect(isHandVerified({ verifiedBy: "  ", verifiedAt: "2026-12-07" })).toBe(false);
    expect(isHandVerified({ verifiedBy: "Vanessa", verifiedAt: "12/07/2026" })).toBe(false);
    expect(isHandVerified({ verifiedBy: "Vanessa" })).toBe(false);
    expect(isHandVerified({ verifiedAt: "2026-12-07" })).toBe(false);
    expect(isHandVerified(null)).toBe(false);
  });
});

describe("sellerTip", () => {
  it("names the brand only when the owner marked no exact listing", () => {
    expect(sellerTip({ noExactListing: true }, "Hape")).toBe(
      "Check that the seller is Hape or Amazon."
    );
    expect(sellerTip({}, "Hape")).toBeNull();
    expect(sellerTip({ noExactListing: false }, "Hape")).toBeNull();
    expect(sellerTip({ noExactListing: true }, "")).toBeNull();
    expect(sellerTip({ noExactListing: true }, undefined)).toBeNull();
  });
});

function pick(link: ReviewPickData["affiliateLinks"]): ReviewPickData {
  return {
    _id: "review-hape",
    productName: "Hape Pound and Tap Bench",
    slug: { current: "hape-pound-and-tap-bench" },
    brand: "Hape",
    safetyScore: 80,
    ageRange: { minMonths: 12, maxMonths: 36 },
    recallCheckedAt: null,
    affiliateLinks: link,
  };
}

const tagCount = (href: string | null) => (href ?? "").split("tag=").length - 1;

describe("ReviewPickCard seller tip", () => {
  it("shows the tip after the buy link, and the link keeps exactly one tag=", () => {
    const { container } = render(
      createElement(ReviewPickCard, {
        review: pick([
          {
            partnerId: "amazon",
            url: "https://www.amazon.com/s?k=Hape%20Pound%20and%20Tap%20Bench",
            tag: "safeneststore-20",
            noExactListing: true,
            verifiedBy: "Owner",
            verifiedAt: "2026-12-07",
          },
        ]),
      })
    );
    const buy = container.querySelector('a[rel~="sponsored"]');
    expect(buy).not.toBeNull();
    expect(tagCount(buy!.getAttribute("href"))).toBe(1);
    const tip = Array.from(container.querySelectorAll("p")).find(
      (p) => p.textContent === "Check that the seller is Hape or Amazon."
    );
    expect(tip).toBeDefined();
    expect(
      buy!.compareDocumentPosition(tip!) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it("shows no tip for a product-page link, which keeps exactly one tag=", () => {
    const { container } = render(
      createElement(ReviewPickCard, {
        review: pick([
          {
            partnerId: "amazon",
            url: amazonProductUrl(PLACEHOLDER_ASIN),
            tag: "safeneststore-20",
            verifiedBy: "Owner",
            verifiedAt: "2026-12-07",
          },
        ]),
      })
    );
    expect(container.textContent).not.toContain("Check that the seller is");
    const buy = container.querySelector('a[rel~="sponsored"]');
    expect(buy).not.toBeNull();
    expect(tagCount(buy!.getAttribute("href"))).toBe(1);
  });
});
