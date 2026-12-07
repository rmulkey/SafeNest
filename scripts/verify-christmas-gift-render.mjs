#!/usr/bin/env node
/**
 * Check that each Christmas gift list renders the way it was built.
 *
 * For each list it fetches /blog/<slug> and fails unless:
 *   - HTTP 200, and not a "not found" page served with 200: on this site an
 *     unknown /blog slug returns HTTP 200 with <title>Post Not Found</title> and
 *     robots noindex (measured 2026-12-07), so status alone does not fail closed;
 *   - no robots noindex;
 *   - the <h1> is the list title and the canonical selection note is on the page;
 *   - <main> holds exactly 7 amazon.com links, each with exactly one `tag=` and a
 *     rel containing nofollow and sponsored;
 *   - the affiliate disclosure appears before the first of them;
 *   - <main> links exactly the 7 review pages of the frozen picks;
 *   - the "Where to find the toys in this post" shelf is absent (every pick is inline);
 *   - every internal link inside <article> returns 200;
 *   - each pick is a <section id="pick-<slug>"> card, in frozen pick order, with
 *     one <h3>, and no link inside a card carries an aria-label (open item #3:
 *     the old card link's aria-label hid the recall line);
 *   - unless --skip-sitemap, /sitemap.xml lists the post.
 *
 * With --expect-glance (after the picks-first content patch), also:
 *   - the "at a glance" box has 7 rows whose #pick- links follow the frozen
 *     order and resolve to cards on the page; each row's editorial score equals
 *     its card's "Safety NN", and each row says "(manufacturer)";
 *   - no amazon link inside the box;
 *   - the chips nav links the other 7 lists, with one aria-current;
 *   - the disclosure starts after the box and before the first amazon link;
 *   - selectionSummary() comes before the first card and selectionNote() after
 *     the last.
 *
 * Text is compared after stripping tags, decoding entities and collapsing
 * whitespace: React splits text nodes, so exact HTML matching fails falsely.
 *
 * Usage: node --import tsx scripts/verify-christmas-gift-render.mjs <base>
 *          [--slugs a,b] [--skip-sitemap] [--expect-glance]
 *          [--picks scripts/christmas-gift-picks-2026.json]
 */
import { readFileSync } from "node:fs";
import { AFFILIATE_DISCLOSURE_TEXT } from "../src/components/affiliate/AffiliateDisclosure.tsx";
import { CHRISTMAS_LISTS, CHRISTMAS_SLUGS, selectionNote, selectionSummary } from "./lib/christmas-gift-lists.mjs";
import { decode, visible, normalize, resolveStreamed, region, anchors } from "./lib/rendered-html.mjs";

const args = process.argv.slice(2);
const base = (args.find((a) => /^https?:\/\//.test(a)) ?? "").replace(/\/+$/, "");
if (!base) {
  console.error("usage: verify-christmas-gift-render.mjs <base> [--slugs a,b] [--skip-sitemap] [--picks file]");
  process.exit(2);
}
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const onlySlugs = opt("--slugs")?.split(",").map((s) => s.trim()).filter(Boolean);
const skipSitemap = args.includes("--skip-sitemap");
const expectGlance = args.includes("--expect-glance");
const picksPath = opt("--picks") ?? new URL("./christmas-gift-picks-2026.json", import.meta.url);
const frozen = JSON.parse(readFileSync(picksPath, "utf8"));
const picksBySlug = new Map(frozen.lists.map((l) => [l.slug, l.picks.map((p) => p.slug)]));

const lists = CHRISTMAS_LISTS.filter((l) => !onlySlugs || onlySlugs.includes(l.slug));
if (onlySlugs && lists.length !== onlySlugs.length) {
  console.error(`unknown slug in --slugs: ${onlySlugs.filter((s) => !CHRISTMAS_LISTS.some((l) => l.slug === s)).join(", ")}`);
  process.exit(2);
}

const statusCache = new Map();
async function status(url) {
  if (!statusCache.has(url)) {
    statusCache.set(
      url,
      fetch(url, { redirect: "manual" })
        .then(async (r) => {
          await r.arrayBuffer();
          return r.status;
        })
        .catch((e) => `error ${e.message}`)
    );
  }
  return statusCache.get(url);
}

let sitemap = null;
if (!skipSitemap) {
  const res = await fetch(`${base}/sitemap.xml`);
  sitemap = res.ok ? await res.text() : "";
  if (!res.ok) console.log(`sitemap.xml: HTTP ${res.status}`);
}

let failed = 0;
for (const list of lists) {
  const reasons = [];
  const path = `/blog/${list.slug}`;
  const res = await fetch(`${base}${path}`, { redirect: "manual" });
  const html = resolveStreamed(await res.text());
  const robots = html.match(/<meta\b[^>]*name="robots"[^>]*content="([^"]*)"/i)?.[1] ?? "";
  const title = visible(html.match(/<title>([\s\S]*?)<\/title>/i)?.[1] ?? "");
  if (res.status !== 200) {
    reasons.push(`HTTP ${res.status}`);
  } else if (/not found/i.test(title)) {
    reasons.push(`not-found page served with HTTP 200 (title "${title}", robots "${robots}")`);
  } else {
    if (/noindex/i.test(robots)) reasons.push(`robots "${robots}"`);
    const main = region(html, "main") ?? html;
    const article = region(html, "article") ?? main;
    const text = visible(html);

    const h1 = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
    const h1Text = h1 ? visible(h1[1]) : null;
    if (h1Text !== normalize(list.title)) reasons.push(`h1 is ${JSON.stringify(h1Text)}, expected ${JSON.stringify(list.title)}`);
    if (!text.includes(normalize(selectionNote(list)))) reasons.push("selection note missing");

    const links = anchors(main);
    const amazon = links.filter((a) => /amazon\.com/i.test(a.href));
    if (amazon.length !== 7) reasons.push(`${amazon.length} amazon.com links (need 7)`);
    for (const a of amazon) {
      const tags = (a.href.match(/[?&]tag=/g) ?? []).length;
      if (tags !== 1) reasons.push(`amazon link with ${tags} tag= : ${a.href}`);
      const rel = a.rel.split(/\s+/);
      if (!rel.includes("nofollow") || !rel.includes("sponsored")) reasons.push(`amazon link rel="${a.rel}": ${a.href}`);
    }
    if (amazon.length) {
      const before = visible(main.slice(0, amazon[0].index));
      if (!before.includes(normalize(AFFILIATE_DISCLOSURE_TEXT))) reasons.push("affiliate disclosure not before the first amazon link");
    }

    const reviewSlugs = new Set(
      links
        .map((a) => a.href.replace(base, "").match(/^\/reviews\/([^/?#]+)$/)?.[1])
        .filter(Boolean)
    );
    const expected = picksBySlug.get(list.slug) ?? [];
    const missing = expected.filter((s) => !reviewSlugs.has(s));
    const extra = [...reviewSlugs].filter((s) => !expected.includes(s));
    if (reviewSlugs.size !== 7 || missing.length || extra.length) {
      reasons.push(
        `review links ${reviewSlugs.size} (need the 7 picks)` +
          (missing.length ? `; missing ${missing.join(", ")}` : "") +
          (extra.length ? `; unexpected ${extra.join(", ")}` : "")
      );
    }

    if (text.includes("Where to find the toys in this post")) reasons.push('"Where to find the toys in this post" shelf is present');

    // Pick cards: a section per pick, in order, each with one h3 and no
    // aria-label on its links.
    const cards = [...main.matchAll(/<section\b[^>]*\bid="pick-([^"]+)"[^>]*>/gi)].map((m) => {
      const end = main.indexOf("</section>", m.index);
      return { slug: decode(m[1]), index: m.index, end: end < 0 ? main.length : end, html: main.slice(m.index, end < 0 ? main.length : end) };
    });
    if (cards.map((c) => c.slug).join(",") !== expected.join(",")) {
      reasons.push(`pick cards ${cards.map((c) => c.slug).join(", ") || "none"} (need the 7 picks in frozen order)`);
    }
    for (const card of cards) {
      const h3 = (card.html.match(/<h3\b/gi) ?? []).length;
      if (h3 !== 1) reasons.push(`card ${card.slug}: ${h3} <h3> (need 1)`);
      if (/<a\b[^>]*\saria-label=/i.test(card.html)) reasons.push(`card ${card.slug}: a link carries aria-label`);
    }

    if (expectGlance) {
      const g = main.search(/<section\b[^>]*aria-labelledby="picks-at-a-glance-heading"/i);
      if (g < 0) {
        reasons.push("at-a-glance box missing");
      } else {
        const gEnd = main.indexOf("</section>", g);
        const glance = main.slice(g, gEnd);
        const rows = [...glance.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)]
          .map((m) => m[1])
          .filter((li) => /href="#pick-/.test(li));
        const rowSlugs = rows.map((li) => li.match(/href="#pick-([^"]+)"/)?.[1]);
        if (rows.length !== 7 || rowSlugs.join(",") !== expected.join(",")) {
          reasons.push(`glance rows ${rowSlugs.join(", ") || "none"} (need the 7 picks in frozen order)`);
        }
        rows.forEach((li, i) => {
          const rowText = visible(li);
          const card = cards.find((c) => c.slug === rowSlugs[i]);
          if (!card) reasons.push(`glance row ${i + 1}: #pick-${rowSlugs[i]} has no card on the page`);
          if (!rowText.includes("(manufacturer)")) reasons.push(`glance row ${i + 1}: no "(manufacturer)"`);
          const score = rowText.match(/Editorial safety score (\d+)\/100/)?.[1];
          const cardScore = card ? visible(card.html).match(/Safety (\d+)/)?.[1] : undefined;
          if (!score) reasons.push(`glance row ${i + 1}: no "Editorial safety score NN/100"`);
          else if (score !== cardScore) reasons.push(`glance row ${i + 1}: score ${score} but card says ${cardScore}`);
        });
        if (anchors(glance).some((a) => /amazon\./i.test(a.href))) reasons.push("amazon link inside the glance box");

        const navAt = main.search(/<nav\b[^>]*aria-label="Christmas lists by age"/i);
        if (navAt < 0) {
          reasons.push("Christmas lists chips nav missing");
        } else {
          const nav = main.slice(navAt, main.indexOf("</nav>", navAt));
          const chipSlugs = anchors(nav)
            .map((a) => a.href.replace(base, "").match(/^\/blog\/([^/?#]+)$/)?.[1])
            .filter(Boolean);
          const others = CHRISTMAS_SLUGS.filter((s) => s !== list.slug);
          if (chipSlugs.slice().sort().join(",") !== others.slice().sort().join(",")) {
            reasons.push(`chips link ${chipSlugs.length} lists (need the other 7)`);
          }
          const current = (nav.match(/aria-current="page"/g) ?? []).length;
          if (current !== 1) reasons.push(`chips have ${current} aria-current (need 1)`);
        }

        const disclosure = normalize(AFFILIATE_DISCLOSURE_TEXT);
        if (visible(main.slice(0, gEnd)).includes(disclosure)) reasons.push("disclosure is not after the glance box");
        if (amazon.length && !visible(main.slice(gEnd, amazon[0].index)).includes(disclosure)) {
          reasons.push("disclosure is not between the glance box and the first amazon link");
        }
        if (cards.length) {
          if (!visible(main.slice(0, cards[0].index)).includes(normalize(selectionSummary()))) {
            reasons.push("selection summary is not before the first card");
          }
          if (!visible(main.slice(cards[cards.length - 1].end)).includes(normalize(selectionNote(list)))) {
            reasons.push("selection note is not after the last card");
          }
        }
      }
    }

    const internal = [
      ...new Set(
        anchors(article)
          .map((a) => a.href)
          .filter((h) => (h.startsWith("/") && !h.startsWith("//")) || h.startsWith(`${base}/`))
          .map((h) => (h.startsWith("/") ? `${base}${h}` : h).replace(/#.*$/, ""))
      ),
    ];
    for (const url of internal) {
      const s = await status(url);
      if (s !== 200) reasons.push(`internal link ${url.replace(base, "")} -> ${s}`);
    }

    if (sitemap !== null && !sitemap.includes(`${path}</loc>`)) reasons.push("not in sitemap.xml");
  }
  if (reasons.length) failed++;
  console.log(`${reasons.length ? "FAIL" : "PASS"}  ${path}${reasons.length ? `\n        - ${reasons.join("\n        - ")}` : ""}`);
}
console.log(`\n${lists.length - failed}/${lists.length} passed`);
if (failed) process.exit(1);
