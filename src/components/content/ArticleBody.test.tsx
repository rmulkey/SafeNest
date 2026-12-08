/** @vitest-environment jsdom */
import type { ReactNode } from "react";
import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ArticleBody, type PortableBlock } from "./ArticleBody";
import type { ReviewPickData } from "./ReviewPickCard";
import {
  AffiliateDisclosure,
  AFFILIATE_DISCLOSURE_TEXT,
} from "@/components/affiliate/AffiliateDisclosure";
import { recallSearchStatement } from "@/lib/content/evidence";
import { recallMatchOnFile } from "@/lib/recalls/search-window";

/**
 * The Christmas lists' layout after the picks-first content patch: intro, the
 * at-a-glance marker, the one-line summary, the sibling pointer, seven
 * h3 + pick + blurb groups, then "How we chose these seven" and the selection
 * note. The patch is applied to live content only after this code ships, so
 * the rendering it depends on (one heading per card, the recall line outside
 * every link, the disclosure directly before the first buy button and after the
 * summary box) is checked here first.
 */

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: ReactNode } & Record<string, unknown>) => (
    <a href={href} {...(rest as Record<string, string>)}>
      {children}
    </a>
  ),
}));

const span = (text: string, marks: string[] = []) => ({ _type: "span", _key: `s-${text.slice(0, 12)}`, text, marks });
const block = (key: string, text: string, style = "normal", extra: Partial<PortableBlock> = {}): PortableBlock => ({
  _type: "block",
  _key: key,
  style,
  children: [span(text)],
  markDefs: [],
  ...extra,
});

const picks: ReviewPickData[] = Array.from({ length: 7 }, (_, i) => ({
  _id: `review-toy-${i + 1}`,
  productName: `Toy ${i + 1}`,
  slug: { current: `toy-${i + 1}` },
  safetyScore: 80 + i,
  ageRange: { minMonths: 36, maxMonths: 72 },
  mainImage: null,
  hasActiveRecall: false,
  recallCheckedAt: "2026-12-01T10:00:00Z",
  affiliateLinks: [{ url: `https://www.amazon.com/s?k=toy+${i + 1}`, tag: "safeneststore-20" }],
}));

/** The card's recall line. One place to change if the card's call changes. */
const expectedRecallLine = (r: ReviewPickData) =>
  recallSearchStatement(r, recallMatchOnFile(r));

function christmasBody(): PortableBlock[] {
  return [
    block("b2", "Three is when games with rules start to work."),
    { _type: "picksAtAGlance", _key: "glance" },
    {
      _type: "block",
      _key: "howwechose-line",
      style: "normal",
      children: [span("Picked on age-label fit. "), span("How we chose these seven ↓", ["l1"])],
      markDefs: [{ _type: "link", _key: "l1", href: "#how-we-chose-these-seven" }],
    },
    {
      _type: "block",
      _key: "b14",
      style: "normal",
      children: [span("For a cousin, the girls' list. ", ["l2"])],
      markDefs: [{ _type: "link", _key: "l2", href: "/blog/christmas-gifts-for-3-year-old-girls" }],
    },
    ...picks.flatMap((review, i) => [
      block(`h${i}`, `${i + 1}. ${review.productName}`, "h3"),
      { _type: "reviewPick", _key: `pick${i + 1}`, review },
      block(`blurb${i}`, `Blurb for pick ${i + 1}.`),
    ]),
    block("b4", "How we chose these seven", "h2"),
    block("b6", "Every toy on this list carries a manufacturer age label."),
    block("b44", "Before it goes under the tree", "h2"),
  ];
}

function render(body: PortableBlock[]) {
  const html = renderToStaticMarkup(
    <ArticleBody
      body={body}
      beforeFirstPick={<AffiliateDisclosure className="my-6" />}
      glanceFooter={<nav aria-label="Christmas lists by age">chips</nav>}
    />
  );
  const root = document.createElement("div");
  root.innerHTML = html;
  return root;
}

const norm = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

describe("ArticleBody pick cards", () => {
  const root = render(christmasBody());
  const cards = [...root.querySelectorAll<HTMLElement>('section[id^="pick-"]')];

  it("renders one card per pick, each headed by the stored h3 text", () => {
    expect(cards).toHaveLength(7);
    cards.forEach((card, i) => {
      expect(card.id).toBe(`pick-${picks[i].slug.current}`);
      const headings = card.querySelectorAll("h3");
      expect(headings).toHaveLength(1);
      expect(norm(headings[0].textContent)).toBe(`${i + 1}. ${picks[i].productName}`);
      expect(card.getAttribute("aria-labelledby")).toBe(headings[0].id);
    });
    // The stored h3s are not rendered a second time outside the cards.
    expect(root.querySelectorAll("h3")).toHaveLength(7);
  });

  it("puts no aria-label on the card, so the recall line is announced", () => {
    cards.forEach((card, i) => {
      expect(card.querySelectorAll("[aria-label]")).toHaveLength(0);
      const line = [...card.querySelectorAll("p")].find(
        (p) => norm(p.textContent) === expectedRecallLine(picks[i])
      );
      expect(line, `recall line on card ${i + 1}`).toBeDefined();
      expect(line!.closest("a")).toBeNull();
    });
  });

  it("gives h2s ids and keeps same-page links in the tab", () => {
    expect(root.querySelector("h2#how-we-chose-these-seven")).not.toBeNull();
    expect(root.querySelector("h2#before-it-goes-under-the-tree")).not.toBeNull();
    const jump = root.querySelector('a[href="#how-we-chose-these-seven"]');
    expect(jump).not.toBeNull();
    expect(jump!.hasAttribute("target")).toBe(false);
  });

  it("de-duplicates repeated h2 ids", () => {
    const dup = render([block("x1", "More lists", "h2"), block("x2", "More lists", "h2")]);
    expect([...dup.querySelectorAll("h2")].map((h) => h.id)).toEqual(["more-lists", "more-lists-2"]);
  });
});

describe("ArticleBody picks at a glance", () => {
  const root = render(christmasBody());
  const glance = root.querySelector<HTMLElement>('section[aria-labelledby="picks-at-a-glance-heading"]')!;
  const cards = [...root.querySelectorAll<HTMLElement>('section[id^="pick-"]')];

  it("lists the seven picks in order, each jumping to its card", () => {
    expect(glance).not.toBeNull();
    expect(norm(glance.querySelector("h2")!.textContent)).toBe("The seven at a glance");
    const rows = [...glance.querySelectorAll("ol > li")];
    expect(rows).toHaveLength(7);
    rows.forEach((row, i) => {
      const href = row.querySelector("a")!.getAttribute("href")!;
      expect(href).toBe(`#pick-${picks[i].slug.current}`);
      expect(root.querySelector(href)).toBe(cards[i]);
      expect(norm(row.textContent)).toBe(
        `${picks[i].productName} · Ages 3–6 years (manufacturer) · Editorial safety score ${picks[i].safetyScore}/100`
      );
    });
    expect(glance.querySelector('a[href*="amazon"]')).toBeNull();
    expect(glance.querySelector('nav[aria-label="Christmas lists by age"]')).not.toBeNull();
  });

  it("places the disclosure once, after the glance box and directly before the first card", () => {
    const disclosures = [...root.querySelectorAll("p")].filter((p) =>
      norm(p.textContent).includes(AFFILIATE_DISCLOSURE_TEXT)
    );
    expect(disclosures).toHaveLength(1);
    const wrapper = disclosures[0].parentElement!;
    expect(wrapper.nextElementSibling).toBe(cards[0]);
    expect(glance.compareDocumentPosition(disclosures[0]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const firstBuy = root.querySelector('a[rel~="sponsored"]')!;
    expect(disclosures[0].compareDocumentPosition(firstBuy) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("renders no glance box without the marker block", () => {
    const plain = render(christmasBody().filter((b) => b._type !== "picksAtAGlance"));
    expect(plain.querySelector('section[aria-labelledby="picks-at-a-glance-heading"]')).toBeNull();
    expect(plain.querySelectorAll('section[id^="pick-"]')).toHaveLength(7);
  });
});
/**
 * The magnet post's "Recall lines for reviewed toys" block. The sentence is
 * recallSearchStatement from each review's stored window, never text in
 * content, so the block's rendering is checked before the content write.
 */
describe("ArticleBody recall lines for reviewed toys", () => {
  const reviews = [
    {
      _id: "review-a",
      productName: "Tile Set A",
      slug: { current: "tile-set-a" },
      hasActiveRecall: false,
      recallCheckedAt: "2026-12-08T00:11:49Z",
      recallSearchFrom: "1973-01-01",
      recallSearchTo: "2026-12-08",
      pendingRecalls: [],
      pastRecalls: [],
    },
    {
      _id: "review-b",
      productName: "Block Set B",
      slug: { current: "block-set-b" },
      hasActiveRecall: false,
      recallCheckedAt: "2026-12-01T10:00:00Z",
      pendingRecalls: [{ recallNumber: "26999", recallDate: "2026-11-20" }],
      pastRecalls: [],
    },
    {
      _id: "review-c",
      productName: "Puzzle C",
      slug: { current: "puzzle-c" },
      hasActiveRecall: true,
      recallCheckedAt: "2026-12-08T00:11:49Z",
      recallSearchFrom: "1973-01-01",
      recallSearchTo: "2026-12-08",
    },
  ];
  const body: PortableBlock[] = [
    block("mag2026-h2", "Two 2026 recalls of magnetic building cubes", "h2"),
    { _type: "reviewRecallLines", _key: "mag2026-lines", reviews: [...reviews, null] },
  ];
  const root = render(body);
  const list = root.querySelector<HTMLElement>("ul[data-review-recall-lines]");
  it("renders one item per resolved review, linked to its review", () => {
    expect(list).not.toBeNull();
    const items = [...list!.querySelectorAll("li")];
    expect(items).toHaveLength(3);
    items.forEach((li, i) => {
      const a = li.querySelector("a")!;
      expect(a.getAttribute("href")).toBe(`/reviews/${reviews[i].slug.current}`);
      expect(norm(a.textContent)).toBe(reviews[i].productName);
    });
  });
  it("prints exactly recallSearchStatement for each review, outside the link", () => {
    const items = [...list!.querySelectorAll("li")];
    items.forEach((li, i) => {
      const expected = recallSearchStatement(reviews[i], recallMatchOnFile(reviews[i]));
      const line = li.querySelector("[data-recall-line]")!;
      expect(norm(line.textContent)).toBe(expected);
      expect(line.closest("a")).toBeNull();
      expect(norm(li.textContent)).toBe(`${reviews[i].productName}: ${expected}`);
    });
  });
  it("renders nothing when no reference resolves", () => {
    const empty = render([{ _type: "reviewRecallLines", _key: "x", reviews: [null, { _ref: "review-a" }] }]);
    expect(empty.querySelector("ul[data-review-recall-lines]")).toBeNull();
  });
});
