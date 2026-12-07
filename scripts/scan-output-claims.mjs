#!/usr/bin/env node
/**
 * Scan RENDERED OUTPUT (not source) for prohibited claims.
 *
 * Editing a component is not proof that production changed: content also comes
 * from Sanity, seed scripts, cached pages, and metadata. This scans the served
 * HTML of representative pages and exits non-zero if any forbidden phrase
 * survives, so it can gate a deploy.
 *
 * Text drawn into Open Graph / Twitter images is checked from SOURCE instead,
 * because this scanner cannot read PNGs. "Independently safety-scored" sat in
 * the tagline of 12 generated share images while every page scanned CLEAN. The
 * source pass reads every opengraph-image.tsx / twitter-image.tsx under src/app
 * against the same rules.
 *
 * CPSC quotes (F-04). /recalls republishes CPSC hazard and remedy text
 * verbatim, and some of it says "CPSC-approved" (e.g. an ATV action plan). That
 * is CPSC's wording, must not be edited, and is not SafeNest claiming approval.
 * RecallList marks those elements with data-quote-source="cpsc"; only the
 * "cpsc approved" / "cpsc-approved" phrases are evaluated with those elements
 * (and the self.__next_f flight scripts, which repeat them as JSON) removed.
 * Every other phrase still scans the full HTML, quotes included.
 *
 * Joined text (G-09). In this build a multi-line JSX text node that follows an
 * {expression} and contains an HTML entity (&copy;, &apos;) loses its leading
 * space, so "© 2026 SafeNest" rendered as "© 2026SafeNest". React separates
 * adjacent text nodes with <!-- -->, so a word character or punctuation right
 * before that marker and a letter right after it is text that reads joined.
 * Each one is reported as a "joined-text" violation with a 40-character excerpt.
 *
 * Usage:
 *   node scripts/scan-output-claims.mjs                      # live site
 *   node scripts/scan-output-claims.mjs http://localhost:3000 # local prod build
 */
import fs from "node:fs";
import nodePath from "node:path";
import { fileURLToPath } from "node:url";

const BASE = process.argv[2] || "https://safenesttoys.com";

/**
 * Pages to scan.
 *
 * Previously a hand-maintained list of 13 paths. That is how
 * "independently safety-scored" survived on 14 live pages and "parent-tested" on
 * /gift-guides: none of them were on the list. The scanner now reads the sitemap,
 * so any page the site asks Google to index is also a page this checks.
 *
 * SAMPLE=<n> limits the crawl while iterating; the default is everything.
 */
async function resolvePaths() {
  const res = await fetch(`${BASE}/sitemap.xml`);
  if (!res.ok) {
    throw new Error(`sitemap.xml -> HTTP ${res.status}; cannot determine pages to scan`);
  }
  const xml = await res.text();
  const paths = [
    ...new Set([
      ...[...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname),
      // /llms.txt is not in the sitemap — it is addressed to models, not to
      // Google — but it restates the scoring methodology in prose, which makes
      // it exactly the kind of page that can drift into claiming testing
      // SafeNest does not do. Scan it for the same forbidden phrasings.
      "/llms.txt",
    ]),
  ].sort();
  const limit = Number(process.env.SAMPLE || 0);
  if (limit > 0 && paths.length > limit) {
    const step = Math.ceil(paths.length / limit);
    return paths.filter((_, i) => i % step === 0);
  }
  return paths;
}

const PATHS = await resolvePaths();

/** Phrases that must not appear in rendered output. */
const FORBIDDEN = [
  "50+ review",
  "50+ expert",
  "50+ toys",
  "50+ safety",
  "run the small-parts test",
  "runs the small-parts test",
  "within 24 hours",
  "recall feeds daily",
  "monitored daily",
  "daily recall monitoring",
  "confirm which recognized",
  "standards we evaluate against",
  "expert-curated",
  "expert curated",
  "expert reviewed",
  "expert-reviewed",
  "expert review",
  "safety experts",
  "independently tested",
  "laboratory tested",
  "lab tested",
  "lab-tested",
  "certified safe",
  "proven safe",
  "guaranteed safe",
  "cpsc approved",
  "cpsc-approved",
  "higher scores indicate safer",
  "no choking hazard",
  "safe from birth",
  "completely safe",
  "certified by safenest",
  "all 50 toys",
  // ─── Final production cleanup ─────────────────────────────────────────────
  // Unsupported price language. SafeNest does not track prices, so it cannot
  // claim to show the latest or best one. "current price" is permitted only
  // inside the merchant CTA, which is checked separately below.
  "see the latest price and availability",
  "latest price",
  "best price",
  "buy now",
  // Endorsement language: a score is not a pick, and SafeNest approves nothing.
  "safety pick",
  "safenest approved",
  "recommended as safe",
  // The removed numerical-cap model.
  "editorial scoring, with limits",
  "with limits",
  // Unattributed manufacturer expert claims.
  "developmentally staged by experts",
  // Verification claims: the scoring and recall checks are real, but SafeNest is
  // not a third party to itself and does not physically test anything.
  "independently safety-scored",
  "independently tested",
  "independent safety score",
  "parent-tested",
  "parent tested",
  "vetted by parents",
  "safety-tested",
  "we tested",
  "expert-designed",
  "expert designed",
  "expert-approved",
  "professionally reviewed",
  // Age-formatter regressions.
  "2 years\u20133 years",
  "1 years",
  "years\u2013 ",
];

/**
 * Phrases that are allowed, but only inside a specific context. The merchant CTA
 * legitimately says "Check current price at Amazon" — that describes what the
 * reader will do at the merchant, and claims nothing about SafeNest checking it.
 */
const CONTEXTUAL_ALLOWANCES = [
  { phrase: "current price", allowedWithin: "check current price at" },
  // Attributing a claim to the manufacturer is the required fix, not a
  // violation: "The manufacturer describes the activities as expert-designed".
  { phrase: "expert-designed", allowedWithin: "manufacturer describes" },
  { phrase: "expert-designed", allowedWithin: "manufacturer states" },
  { phrase: "expert designed", allowedWithin: "manufacturer describes" },
  { phrase: "expert", allowedWithin: "manufacturer describes" },
  { phrase: "expert", allowedWithin: "manufacturer states" },
];

/** Allowed when explicitly negated, e.g. "not laboratory tested". */
const NEGATION =
  /\b(no|not|never|without|non|neither|nor|isn't|aren't|doesn't|don't|cannot|can't)\b[^.!?;]{0,45}$/i;

async function fetchText(url) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": "SafeNest-output-scan" },
        redirect: "follow",
      });
      if (res.ok) return await res.text();
    } catch {
      /* retry */
    }
    await new Promise((r) => setTimeout(r, 1500 * attempt));
  }
  return null;
}

/**
 * Phrases evaluated with CPSC-quoted elements removed (F-04). CPSC approves
 * nothing, so SafeNest must never say it does, but CPSC's own recall text uses
 * the phrase and is republished unedited.
 */
const CPSC_QUOTE_EXEMPT = new Set(["cpsc approved", "cpsc-approved"]);
const GENERAL_PHRASES = FORBIDDEN.filter((p) => !CPSC_QUOTE_EXEMPT.has(p));
const CPSC_RULE_PHRASES = FORBIDDEN.filter((p) => CPSC_QUOTE_EXEMPT.has(p));

/** Remove elements RecallList marks as verbatim CPSC text. */
function stripCpscQuotes(html) {
  return html.replace(
    /<(dd|p|span|div|blockquote)\b[^>]*\bdata-quote-source="cpsc"[^>]*>[\s\S]*?<\/\1>/gi,
    " "
  );
}

/** Remove the RSC flight payload, which repeats rendered text as JSON. */
function stripFlightScripts(html) {
  return html.replace(/<script\b[^>]*>\s*self\.__next_f[\s\S]*?<\/script>/gi, " ");
}

/** Collapse RSC escaping and whitespace so multi-line JSX prose reads contiguously. */
function flatten(text) {
  return text.replace(/\\n|\\"/g, " ").replace(/\s+/g, " ");
}

/** Forbidden phrases in already lowercased, whitespace-flattened text. */
function findForbidden(lower, phrases = FORBIDDEN) {
  const hits = [];
  for (const phrase of phrases) {
    let from = 0;
    for (;;) {
      const idx = lower.indexOf(phrase, from);
      if (idx === -1) break;
      const preceding = lower.slice(Math.max(0, idx - 60), idx);
      const window = lower.slice(Math.max(0, idx - 90), idx + phrase.length + 40);
      const allowed = CONTEXTUAL_ALLOWANCES.some(
        (a) => a.phrase === phrase && window.includes(a.allowedWithin)
      );
      if (!allowed && !NEGATION.test(preceding)) hits.push(phrase);
      from = idx + phrase.length;
    }
  }
  return [...new Set(hits)];
}

/** G-09: adjacent text nodes that render with no space between them. */
function findJoinedText(html) {
  if (!/<html[\s>]/i.test(html)) return [];
  const body = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ");
  const hits = [];
  for (const m of body.matchAll(/[\w.,;:)]<!-- -->[A-Za-z(]/g)) {
    const excerpt = body
      .slice(Math.max(0, m.index - 16), m.index + 24)
      .replace(/\s+/g, " ");
    hits.push(`joined-text: "${excerpt}"`);
  }
  return hits;
}

let violations = 0;
let scanned = 0;

for (const path of PATHS) {
  const html = await fetchText(`${BASE}${path}`);
  if (html === null) {
    console.log(`  ${path.padEnd(52)} FETCH FAILED`);
    violations++;
    continue;
  }
  scanned++;
  const unique = [
    ...findForbidden(flatten(html).toLowerCase(), GENERAL_PHRASES),
    ...findForbidden(
      flatten(stripCpscQuotes(stripFlightScripts(html))).toLowerCase(),
      CPSC_RULE_PHRASES
    ),
    ...findJoinedText(html),
  ];
  violations += unique.length;
  console.log(
    `  ${path.padEnd(52)} ${unique.length === 0 ? "CLEAN" : "VIOLATIONS: " + unique.join(", ")}`
  );
}

// Image text: generated share images are PNGs, so read their source.
const APP_DIR = fileURLToPath(new URL("../src/app/", import.meta.url));
const ROOT_DIR = fileURLToPath(new URL("../", import.meta.url));
function imageSources(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = nodePath.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...imageSources(full));
    else if (entry.name === "opengraph-image.tsx" || entry.name === "twitter-image.tsx") out.push(full);
  }
  return out;
}
for (const file of imageSources(APP_DIR).sort()) {
  const lower = fs.readFileSync(file, "utf8").replace(/\s+/g, " ").toLowerCase();
  const unique = findForbidden(lower);
  violations += unique.length;
  console.log(
    `  [og-source] ${nodePath.relative(ROOT_DIR, file)}  ${unique.length === 0 ? "CLEAN" : "VIOLATIONS: " + unique.join(", ")}`
  );
}

console.log(`\nscanned ${scanned}/${PATHS.length} pages · violations: ${violations}`);
if (violations > 0) {
  console.error(
    "\nFAILED: prohibited claims remain in rendered output. Editing a component is not sufficient — check Sanity content, seed scripts, and cached pages."
  );
  process.exit(1);
}
console.log("PASSED: no prohibited claims in rendered output.");
