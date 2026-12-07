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
 *   - unless --skip-sitemap, /sitemap.xml lists the post.
 *
 * Text is compared after stripping tags, decoding entities and collapsing
 * whitespace: React splits text nodes, so exact HTML matching fails falsely.
 *
 * Usage: node --import tsx scripts/verify-christmas-gift-render.mjs <base>
 *          [--slugs a,b] [--skip-sitemap] [--picks scripts/christmas-gift-picks-2026.json]
 */
import { readFileSync } from "node:fs";
import { AFFILIATE_DISCLOSURE_TEXT } from "../src/components/affiliate/AffiliateDisclosure.tsx";
import { CHRISTMAS_LISTS, selectionNote } from "./lib/christmas-gift-lists.mjs";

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
const picksPath = opt("--picks") ?? new URL("./christmas-gift-picks-2026.json", import.meta.url);
const frozen = JSON.parse(readFileSync(picksPath, "utf8"));
const picksBySlug = new Map(frozen.lists.map((l) => [l.slug, l.picks.map((p) => p.slug)]));

const lists = CHRISTMAS_LISTS.filter((l) => !onlySlugs || onlySlugs.includes(l.slug));
if (onlySlugs && lists.length !== onlySlugs.length) {
  console.error(`unknown slug in --slugs: ${onlySlugs.filter((s) => !CHRISTMAS_LISTS.some((l) => l.slug === s)).join(", ")}`);
  process.exit(2);
}

function decode(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}
/** Visible text: scripts, styles and comments dropped, tags to spaces, entities decoded, whitespace collapsed. */
function visible(html) {
  return normalize(
    decode(
      html
        .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
        .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/<[^>]+>/g, " ")
    )
  );
}
function normalize(s) {
  return s.replace(/\s+/g, " ").replace(/ ([.,;:!?])/g, "$1").trim();
}
/** Index of the </div> closing a <div> whose open tag ends at `from`. */
function closingDiv(html, from) {
  const re = /<div\b|<\/div>/gi;
  re.lastIndex = from;
  let depth = 1;
  for (let m; (m = re.exec(html)); ) {
    depth += m[0][1] === "/" ? -1 : 1;
    if (depth === 0) return m.index;
  }
  return html.length;
}
/**
 * The HTML as the browser shows it once React has streamed in. /blog/[slug] is
 * a Partial Prerender: the static shell's <main> holds only a "Loading"
 * fallback, and the post arrives after </main> in <div hidden id="S:n">
 * segments that inline $RC (boundary) and $RS (placeholder) calls move into
 * place (measured on production 2026-12-07). Without this, checks scoped to
 * <main> see the fallback and none of the post.
 */
function resolveStreamed(html) {
  const texts = new Map();
  let doc = "";
  let at = 0;
  // React numbers segments in hex (S:9, S:a, S:1f): a page with more than ten
  // segments, as an uncached local render produces, has ids \d+ would miss.
  const open = /<div hidden id="(S:[0-9a-f]+)">/g;
  for (let m; (m = open.exec(html)); ) {
    const end = closingDiv(html, m.index + m[0].length);
    doc += html.slice(at, m.index);
    texts.set(m[1], html.slice(m.index + m[0].length, end));
    at = end + "</div>".length;
    open.lastIndex = at;
  }
  texts.set("doc", doc + html.slice(at));
  for (const [, kind, a, b] of html.matchAll(/\$R([CS])\("([^"]+)","([^"]+)"\)/g)) {
    const [target, segment] = kind === "C" ? [a, b] : [b, a];
    const content = texts.get(segment);
    const marker = `<template id="${target}"></template>`;
    const host = [...texts.keys()].find((k) => k !== segment && texts.get(k).includes(marker));
    if (content === undefined || !host) continue;
    const t = texts.get(host);
    const start = t.indexOf(marker);
    let end = start + marker.length;
    if (kind === "C") {
      // Replace the fallback up to the boundary's closing <!--/$-->.
      const re = /<!--\$[?!]?-->|<!--\/\$-->/g;
      re.lastIndex = end;
      let depth = 1;
      for (let m; (m = re.exec(t)); ) {
        depth += m[0].startsWith("<!--/") ? -1 : 1;
        if (depth === 0) { end = m.index; break; }
      }
    }
    texts.set(host, t.slice(0, start) + content + t.slice(end));
    texts.delete(segment);
  }
  return texts.get("doc");
}
function region(html, tag) {
  const start = html.search(new RegExp(`<${tag}\\b`, "i"));
  const end = html.lastIndexOf(`</${tag}>`);
  return start >= 0 && end > start ? html.slice(start, end) : null;
}
function anchors(html) {
  return [...html.matchAll(/<a\b[^>]*>/gi)].map((m) => {
    const attr = (n) => m[0].match(new RegExp(`\\s${n}="([^"]*)"`, "i"))?.[1];
    return { index: m.index, href: decode(attr("href") ?? ""), rel: attr("rel") ?? "" };
  });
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
