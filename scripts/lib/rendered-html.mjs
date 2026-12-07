/**
 * Rendered-HTML helpers for the guards that read a page the way a browser shows
 * it: entity decoding, visible text, the streamed Partial Prerender segments
 * put back in place, and simple region and anchor extraction.
 *
 * Moved unchanged from scripts/verify-christmas-gift-render.mjs so
 * scripts/verify-christmas-surfacing.mjs reads pages the same way.
 */

export function decode(s) {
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
export function visible(html) {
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
export function normalize(s) {
  return s.replace(/\s+/g, " ").replace(/ ([.,;:!?])/g, "$1").trim();
}
/** Index of the </div> closing a <div> whose open tag ends at `from`. */
export function closingDiv(html, from) {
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
export function resolveStreamed(html) {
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
export function region(html, tag) {
  const start = html.search(new RegExp(`<${tag}\\b`, "i"));
  const end = html.lastIndexOf(`</${tag}>`);
  return start >= 0 && end > start ? html.slice(start, end) : null;
}
export function anchors(html) {
  return [...html.matchAll(/<a\b[^>]*>/gi)].map((m) => {
    const attr = (n) => m[0].match(new RegExp(`\\s${n}="([^"]*)"`, "i"))?.[1];
    return { index: m.index, href: decode(attr("href") ?? ""), rel: attr("rel") ?? "" };
  });
}
