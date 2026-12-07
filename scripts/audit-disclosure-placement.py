#!/usr/bin/env python3
"""
Affiliate disclosure placement audit against a running site, using headless
Chromium.

WHY THIS EXISTS
The FTC asks for a disclosure that is clear, conspicuous and close to the link.
Every guard in scripts/ checked that the disclosure wording exists somewhere on
the page, and the footer carries it on every page, so all of them passed while
9 listing pages had no disclosure in their content at all and 32 showed it only
after the first buy button, up to 13,000 px further down (F-05, C-03, UX-15,
site review 2026-11-25). Placement is a rendering fact, so it needs a browser.

WHAT IT CHECKS
For every sitemap URL, plus the paginated /categories/<slug> pages, at a phone
and a desktop viewport, inside <main>:
  - the visible buy links (a[rel~="sponsored"]). Links inside a fixed element,
    such as the sticky buy bar, are left out because they are not part of the
    reading order. (Only the fixed element itself has no offsetParent, so the
    check walks the link's ancestors: while the cookie banner is up, the hidden
    bar's link sits behind it at y~755-799 on a 390x844 phone.)
  - the first visible leaf element whose text contains the first sentence of
    AFFILIATE_DISCLOSURE_TEXT, read from AffiliateDisclosure.tsx so the wording
    cannot drift from the component.

A page with buy links fails when that disclosure is missing, comes after the
first buy link in document order, or starts below the bottom edge of the
highest buy link on screen (a CSS reorder can put a later element above an
earlier one). A disclosure in the same row as the button counts as beside it.

NOTE ON BROWSER AUTOMATION
This drives Playwright's own bundled Chromium. The default python3 on this
machine has no playwright; use the 3.13 interpreter:
  /Library/Frameworks/Python.framework/Versions/3.13/bin/python3

Run it alone. Like uat-visual.py, it gives spurious findings when other
scanners load the same server at the same time.

Usage:
  python3 scripts/audit-disclosure-placement.py                        # production
  BASE=http://localhost:3000 python3 scripts/audit-disclosure-placement.py
"""

from __future__ import annotations
import asyncio
import os
import re
import sys
import urllib.request
from pathlib import Path
from urllib.parse import urlparse
from playwright.async_api import async_playwright

BASE = os.environ.get("BASE", "https://safenesttoys.com").rstrip("/")
VIEWPORTS = [("mobile", 390, 844), ("desktop", 1280, 800)]
CONCURRENCY = 4
PAGINATED = ["?page=2", "?page=3"]
SOURCE = Path(__file__).resolve().parent.parent / "src/components/affiliate/AffiliateDisclosure.tsx"


def disclosure_sentence() -> str:
    src = SOURCE.read_text(encoding="utf-8")
    m = re.search(r'AFFILIATE_DISCLOSURE_TEXT\s*=\s*"([^"]+)"', src)
    if not m:
        sys.exit(f"cannot read AFFILIATE_DISCLOSURE_TEXT from {SOURCE}")
    first = re.match(r"[^.!?]+[.!?]", m.group(1))
    return re.sub(r"\s+", " ", (first.group(0) if first else m.group(1))).strip()


def sitemap_paths() -> list[str]:
    with urllib.request.urlopen(f"{BASE}/sitemap.xml", timeout=120) as r:
        xml = r.read().decode("utf-8")
    # The local sitemap can emit another origin; only the path is used.
    paths = {urlparse(u.strip()).path or "/" for u in re.findall(r"<loc>([^<]+)</loc>", xml)}
    for p in list(paths):
        if re.fullmatch(r"/categories/[^/]+", p):
            paths.update(p + q for q in PAGINATED)
    return sorted(paths)


PROBE = r"""(disc) => {
  const norm = (s) => (s || "").replace(/\s+/g, " ").trim();
  const main = document.querySelector("main");
  if (!main) return { error: "no <main>" };
  const visible = (e) => e.offsetParent !== null;
  const inFixed = (e) => {
    for (let a = e; a && a !== main; a = a.parentElement) {
      if (getComputedStyle(a).position === "fixed") return true;
    }
    return false;
  };
  const buys = [...main.querySelectorAll('a[rel~="sponsored"]')].filter(
    (e) => visible(e) && !inFixed(e)
  );
  if (!buys.length) return { buys: 0 };
  const top = (e) => Math.round(e.getBoundingClientRect().top + scrollY);
  const leaf = [...main.querySelectorAll("*")].find(
    (e) => e.children.length === 0 && visible(e) && norm(e.textContent).includes(disc)
  );
  const firstBuy = buys[0];
  // Bottom edge of the highest buy link. The review hero puts the disclosure and
  // the buy button side by side in one row (disclosure 6 px lower, centered), and
  // that is placement beside the link, so only a disclosure that starts below
  // the link's bottom edge counts as rendered below it.
  const highest = buys.reduce((a, b) => (top(b) < top(a) ? b : a));
  const highestBuyBottom = top(highest) + Math.round(highest.getBoundingClientRect().height);
  if (!leaf) return { buys: buys.length, firstBuyY: top(firstBuy) };
  const before = !!(leaf.compareDocumentPosition(firstBuy) & Node.DOCUMENT_POSITION_FOLLOWING);
  return { buys: buys.length, firstBuyY: top(firstBuy), highestBuyBottom, discY: top(leaf), before };
}"""


async def check(browser, path: str, disc: str, sem: asyncio.Semaphore, out: list):
    async with sem:
        for name, w, h in VIEWPORTS:
            ctx = await browser.new_context(viewport={"width": w, "height": h})
            page = await ctx.new_page()
            try:
                resp = await page.goto(BASE + path, wait_until="load", timeout=60000)
                status = resp.status if resp else 0
                if status != 200:
                    out.append((path, name, "skip", f"HTTP {status}"))
                    continue
                await page.wait_for_timeout(500)
                r = await page.evaluate(PROBE, disc)
            except Exception as e:  # noqa: BLE001 - report and carry on
                out.append((path, name, "error", str(e).splitlines()[0]))
                continue
            finally:
                await ctx.close()
            if r.get("error"):
                out.append((path, name, "error", r["error"]))
            elif not r.get("buys"):
                out.append((path, name, "nobuy", ""))
            elif "discY" not in r:
                out.append((path, name, "fail", f"no disclosure in <main>; {r['buys']} buy links, first at y={r['firstBuyY']}"))
            elif not r["before"]:
                out.append((path, name, "fail", f"disclosure at y={r['discY']} comes after the first buy link (y={r['firstBuyY']}) in document order"))
            elif r["discY"] >= r["highestBuyBottom"]:
                out.append((path, name, "fail", f"disclosure at y={r['discY']} renders below a buy link ending at y={r['highestBuyBottom']}"))
            else:
                out.append((path, name, "ok", f"disclosure y={r['discY']} < first buy y={r['firstBuyY']}"))


async def main() -> int:
    disc = disclosure_sentence()
    paths = sitemap_paths()
    print(f"disclosure placement audit of {BASE}")
    print(f'disclosure sentence: "{disc}"')
    print(f"pages: {len(paths)} (sitemap + paginated categories) x {len(VIEWPORTS)} viewports\n")
    out: list = []
    sem = asyncio.Semaphore(CONCURRENCY)
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        await asyncio.gather(*(check(browser, path, disc, sem, out) for path in paths))
        await browser.close()
    out.sort()
    failing = sorted({o[0] for o in out if o[2] in ("fail", "error")})
    for path, vp, kind, detail in out:
        if kind in ("fail", "error"):
            print(f"  FAIL {path} [{vp}] {detail}")
    with_buys = {o[0] for o in out if o[2] in ("ok", "fail")}
    skipped = sorted({o[0] for o in out if o[2] == "skip"})
    print()
    print(f"pages with visible buy links : {len(with_buys)}")
    print(f"pages failing placement      : {len(failing)}")
    if skipped:
        print(f"skipped (not 200)            : {len(skipped)} -> {', '.join(skipped)}")
    if failing:
        print("FAILED")
        return 1
    print("PASSED: every page with buy links shows the disclosure before the first one")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
