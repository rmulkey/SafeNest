#!/usr/bin/env node
/**
 * Checks and measures the meta description of every review page.
 *
 * WHY THIS EXISTS
 * The review snippet is the one place on this site where a safety claim is made
 * to someone who has not yet read the page, and it is generated rather than
 * written, so nobody proofreads it. Two things can go wrong silently:
 *
 *  1. The snippet can contradict the page. The description leads with the recall
 *     lookup result and so does the body; if they are ever built from different
 *     data or different wording, a page can tell Google one thing and the reader
 *     another. This compares them per page.
 *  2. The snippet can overreach. "No matching CPSC recall was located in CPSC
 *     records published from <from> to <to>" is a search result. "Not
 *     recalled", "recall-free" or "safe" are claims SafeNest cannot support.
 *     This fails on any of them, and on the old no-match "… as of <date>" form,
 *     which did not say which records were searched.
 *
 * It also prints the measurements the description design is judged on — length
 * distribution, how much text is shared across pages, and how many distinct
 * shapes the 166 descriptions take — because a description that is identical
 * boilerplate page to page is the kind Google discards and rewrites.
 *
 * Usage: node scripts/audit-review-descriptions.mjs [baseUrl]
 */
const BASE = process.argv[2] || "http://localhost:3000";

/** Google truncates display around here; scripts/audit-onpage.mjs enforces it too. */
const MAX_CHARS = 160;
const MIN_CHARS = 70;

/**
 * Claims no snippet may make. The recall lookup found no match on a date; that
 * is not the same as the product not being recalled, and it is not evidence of
 * safety. SafeNest performs no testing and certifies nothing.
 */
const OVERREACH = [
  "not recalled",
  "never recalled",
  "no recalls",
  "recall-free",
  "recall free",
  "no recall exists",
  "is safe",
  "are safe",
  "safe for",
  "certified safe",
  "safety certified",
  "safety-certified",
  "lab tested",
  "lab-tested",
  "laboratory tested",
  "independently tested",
  "we tested",
  "safety tested",
  "safety-tested",
  "proven safe",
  "guaranteed safe",
  "cpsc approved",
  "cpsc-approved",
];

const decode = (s) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/&mdash;/g, "\u2014")
    .replace(/&ndash;/g, "\u2013");

/** React splits text nodes, so compare on normalised whitespace, never raw. */
const normalise = (s) => decode(s).replace(/\s+/g, " ").trim();

async function text(url) {
  const res = await fetch(url, {
    headers: { "user-agent": "safenest-description-audit" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

const RECALL_SENTENCE =
  /(No|A) matching CPSC recall was located(?: for .+?)?(?: in CPSC records published from (\d{4}-\d{2}-\d{2}) to (\d{4}-\d{2}-\d{2})| as of (\d{4}-\d{2}-\d{2}))/g;

/**
 * Every recall lookup result a text states, each reduced to the things that can
 * contradict: whether a match was found, the start of the searched window (null
 * for the "as of" form), and the window's end date. `oldForm` marks the no-match
 * "as of <date>" sentence, which does not say which records were searched.
 */
function recallFacts(haystack) {
  const facts = [...haystack.matchAll(RECALL_SENTENCE)].map((m) => ({
    match: m[1] === "A",
    from: m[2] ?? null,
    date: m[3] ?? m[4],
    oldForm: m[1] === "No" && m[4] !== undefined,
  }));
  if (haystack.includes("No recall search has been recorded")) {
    facts.push({ match: false, from: null, date: null, oldForm: false });
  }
  return facts;
}

const sameFact = (a, b) =>
  a.match === b.match && a.from === b.from && a.date === b.date;

const describeFact = (f) =>
  f.date === null
    ? "no recall search recorded"
    : f.from
      ? `${f.match ? "match" : "no match"} from ${f.from} to ${f.date}`
      : `${f.match ? "match" : "no match"} as of ${f.date}`;

/** Longest substring present in every description. */
function longestCommonSubstring(list) {
  if (list.length === 0) return "";
  const shortest = list.reduce((a, b) => (a.length <= b.length ? a : b));
  const others = list.filter((s) => s !== shortest);
  for (let len = shortest.length; len > 0; len--) {
    for (let start = 0; start + len <= shortest.length; start++) {
      const candidate = shortest.slice(start, start + len);
      if (others.every((s) => s.includes(candidate))) return candidate;
    }
  }
  return "";
}

/**
 * Share of characters sitting in words that nearly every page repeats.
 *
 * A word carried by 90% or more of the descriptions is boilerplate: it says
 * nothing about the particular toy. The rest is what makes the page's snippet
 * its own. Reported as a percentage of all description characters.
 */
function sharedCharShare(list) {
  const pageCount = list.length;
  const seen = new Map();
  for (const d of list) {
    for (const w of new Set(d.split(/\s+/).filter(Boolean))) {
      seen.set(w, (seen.get(w) ?? 0) + 1);
    }
  }
  let shared = 0;
  let total = 0;
  for (const d of list) {
    for (const w of d.split(/\s+/).filter(Boolean)) {
      total += w.length;
      if ((seen.get(w) ?? 0) >= pageCount * 0.9) shared += w.length;
    }
  }
  return total === 0 ? 0 : (shared / total) * 100;
}

/**
 * The description with its per-product values masked, so two pages that differ
 * only in name, score and age collapse to one shape.
 */
function shapeOf(description, productName) {
  let shape = description;
  if (productName) shape = shape.split(productName).join("{product}");
  return shape
    .replace(/\d{4}-\d{2}-\d{2}/g, "{date}")
    .replace(/\d+\s*(?:months?|years?)/gi, "{age}")
    .replace(/\d+/g, "#");
}

async function main() {
  const sitemap = await text(`${BASE}/sitemap.xml`);
  const slugs = [
    ...sitemap.matchAll(/<loc>[^<]*\/reviews\/([^<]+)<\/loc>/g),
  ].map((m) => m[1]);
  if (slugs.length === 0) {
    console.error("No review URLs found in the sitemap.");
    process.exit(1);
  }

  const findings = [];
  const rows = [];
  const queue = [...slugs];
  const WORKERS = 6;

  async function worker() {
    for (;;) {
      const slug = queue.shift();
      if (!slug) return;
      let html;
      try {
        html = await text(`${BASE}/reviews/${slug}`);
      } catch (err) {
        findings.push(`${slug}: fetch failed — ${err.message}`);
        continue;
      }
      const descRaw = html.match(
        /<meta\s+name="description"\s+content="([^"]*)"/i
      );
      if (!descRaw) {
        findings.push(`${slug}: no meta description`);
        continue;
      }
      const description = normalise(descRaw[1]);
      const titleRaw = html.match(/<title>([^<]*)<\/title>/i);
      const title = titleRaw ? normalise(titleRaw[1]) : "";
      // The h1 is the product name as published, which is what the description
      // names; taking it from the page avoids a second source of truth.
      const h1 = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
      const productName = h1
        ? normalise(h1[1].replace(/<[^>]+>/g, " "))
        : null;

      const length = [...description].length;
      if (length > MAX_CHARS) {
        findings.push(`${slug}: description is ${length} chars (max ${MAX_CHARS})`);
      }
      if (length < MIN_CHARS) {
        findings.push(`${slug}: description is ${length} chars (min ${MIN_CHARS})`);
      }

      const lower = description.toLowerCase();
      for (const phrase of OVERREACH) {
        if (lower.includes(phrase)) {
          findings.push(`${slug}: description claims "${phrase}"`);
        }
      }

      // The snippet must answer the recall question, and answer it the way
      // every recall sentence in the page body does.
      const descFacts = recallFacts(description);
      const descFact = descFacts[0] ?? null;
      if (descFact === null) {
        findings.push(`${slug}: description states no recall lookup result`);
      } else {
        if (descFacts.length > 1) {
          findings.push(`${slug}: description states ${descFacts.length} recall lookup results`);
        }
        if (descFacts.some((f) => f.oldForm)) {
          findings.push(`${slug}: description uses the old no-match "as of <date>" form`);
        }
        // Scripts are removed first: the streamed RSC payload repeats the
        // metadata verbatim, so leaving it in would compare the description
        // against a copy of itself instead of against the rendered page.
        const bodyText = normalise(
          html
            .replace(/<script[^>]*>[\s\S]*?<\/script>/g, " ")
            .replace(/<[^>]+>/g, " ")
        );
        const bodyFacts = recallFacts(bodyText);
        if (bodyFacts.length === 0) {
          findings.push(`${slug}: page body states no recall lookup result`);
        }
        if (bodyFacts.some((f) => f.oldForm)) {
          findings.push(`${slug}: page body uses the old no-match "as of <date>" form`);
        }
        for (const bodyFact of bodyFacts) {
          if (!sameFact(bodyFact, descFact)) {
            findings.push(
              `${slug}: description says ${describeFact(descFact)} but the page says ${describeFact(bodyFact)}`
            );
          }
        }
      }
      if (descFact && !/^(No|A) matching CPSC recall|^No recall search/.test(description)) {
        findings.push(`${slug}: description does not lead with the recall lookup result`);
      }
      // A recalled product must not have its recall pushed behind other copy.
      if (descFact?.match && !description.startsWith("A matching CPSC recall")) {
        findings.push(`${slug}: active recall is not the first thing the snippet says`);
      }

      rows.push({ slug, description, title, productName, length });
    }
  }

  await Promise.all(Array.from({ length: WORKERS }, worker));

  const duplicates = new Map();
  for (const r of rows) {
    duplicates.set(r.description, [...(duplicates.get(r.description) ?? []), r.slug]);
  }
  for (const [, slugsWithIt] of duplicates) {
    if (slugsWithIt.length > 1) {
      findings.push(
        `duplicate description on ${slugsWithIt.length} pages: ${slugsWithIt.slice(0, 3).join(", ")}`
      );
    }
  }

  const lengths = rows.map((r) => r.length).sort((a, b) => a - b);
  const median = lengths.length ? lengths[Math.floor(lengths.length / 2)] : 0;
  const descriptions = rows.map((r) => r.description);
  const shapes = new Map();
  for (const r of rows) {
    const shape = shapeOf(r.description, r.productName);
    shapes.set(shape, (shapes.get(shape) ?? 0) + 1);
  }
  const common = longestCommonSubstring(descriptions);

  console.log(`Checked ${rows.length} of ${slugs.length} review pages on ${BASE}\n`);
  console.log("Length (chars)");
  console.log(`  min / median / max      ${lengths[0]} / ${median} / ${lengths[lengths.length - 1]}`);
  console.log(`  over ${MAX_CHARS}                 ${lengths.filter((l) => l > MAX_CHARS).length}`);
  console.log(`  under ${MIN_CHARS}                ${lengths.filter((l) => l < MIN_CHARS).length}`);
  console.log("\nDifferentiation");
  console.log(`  distinct descriptions   ${new Set(descriptions).size} of ${rows.length}`);
  console.log(`  distinct shapes         ${shapes.size}`);
  for (const [shape, n] of [...shapes].sort((a, b) => b[1] - a[1])) {
    console.log(`    ${String(n).padStart(4)}  ${shape}`);
  }
  console.log(`  shared word chars       ${sharedCharShare(descriptions).toFixed(1)}% (words on >=90% of pages)`);
  console.log(`  longest run on all      ${[...common].length} chars: "${common}"`);

  if (findings.length > 0) {
    console.log(`\n${findings.length} finding(s):`);
    for (const f of findings.slice(0, 40)) console.log(`  - ${f}`);
    if (findings.length > 40) console.log(`  … and ${findings.length - 40} more`);
    process.exit(1);
  }
  console.log("\nEvery review snippet answers the recall lookup and agrees with its page.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
