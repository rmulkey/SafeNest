import { createElement, type ReactNode } from "react";
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { recallSearchStatement } from "@/lib/content/evidence";
import { photoFreeSwitchOn } from "@/lib/images/photo-free";

// next/link needs the Next runtime; replace it as ComparisonTable.test.tsx does.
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

// Import after the mock is registered.
import { PhotoFreeProductCard, type PhotoFreeProductCardProps } from "./PhotoFreeProductCard";

const CHECKED_AT = "2026-12-07T05:01:00Z";

const base: PhotoFreeProductCardProps = {
  productName: "Hape Rainbow Bead Abacus",
  slug: { current: "hape-rainbow-bead-abacus" },
  ageRange: { minMonths: 36, maxMonths: 96 },
  safetyScore: 88,
  category: { title: "Educational Toys", slug: { current: "educational-toys" } },
  hasActiveRecall: false,
  recallCheckedAt: CHECKED_AT,
};

function render(props: Partial<PhotoFreeProductCardProps> = {}) {
  return renderToStaticMarkup(<PhotoFreeProductCard {...base} {...props} />);
}

function text(html: string) {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

describe("PhotoFreeProductCard", () => {
  it("renders no image and nothing presented as one", () => {
    const html = render();
    expect(html).not.toContain("<img");
    expect(html).not.toContain('role="img"');
    expect(html).not.toMatch(/\balt=/);
    expect(text(html)).not.toMatch(/photo|image of/i);
  });

  it("keeps the category glyph inside an aria-hidden tile", () => {
    const html = render();
    expect(html).toMatch(/<div aria-hidden="true"[^>]*>\s*<svg/);
    expect(html.match(/<svg/g)).toHaveLength(1);
  });

  it("shows the name, the manufacturer age chip, the score and the recall line", () => {
    const t = text(render());
    expect(t).toContain("Hape Rainbow Bead Abacus");
    expect(t).toContain("Ages 3–8 years (manufacturer)");
    // Tags become spaces in text(), so the score's own <span> leaves one before "/".
    expect(t).toMatch(/Editorial safety score 88 ?\/100/);
    expect(t).toContain(recallSearchStatement({ recallCheckedAt: CHECKED_AT }, false));
    expect(t).not.toContain("Active recall");
  });

  it("links to the review", () => {
    expect(render()).toContain('href="/reviews/hape-rainbow-bead-abacus"');
  });

  it("flags an active recall", () => {
    const t = text(render({ hasActiveRecall: true }));
    expect(t).toContain("Active recall");
    expect(t).toContain(recallSearchStatement({ recallCheckedAt: CHECKED_AT }, true));
  });
});

describe("photoFreeSwitchOn", () => {
  it('is true only for exactly "on"', () => {
    expect(photoFreeSwitchOn("on")).toBe(true);
    for (const v of [undefined, "", "true", "1", "ON", "off"]) {
      expect(photoFreeSwitchOn(v)).toBe(false);
    }
  });
});
