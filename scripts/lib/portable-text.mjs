/**
 * Marker text to Portable Text, for seed scripts that write blog posts.
 *
 * Ported from scripts/seed-holiday-safety-articles.mjs, which keeps its own copy
 * so that already-published articles keep seeding exactly as before. The format:
 * one block per line, each starting `P:`, `H2:`, `H3:` or `BULLET:`, with
 * `[link text](/path)` for links. Copy kept in that form reads as prose when it
 * is reviewed, which is where wording errors get caught.
 *
 * The one change from the original: state lives in a builder rather than at
 * module level. Each document gets its own key counter, so a re-run produces the
 * same keys, and its own record of every href it saw, so a seed can resolve
 * them all before it writes anything.
 */

const LINK_RE = /\[([^\]]+)\]\(([^)]+)\)/g;

/**
 * A fresh builder: { key, spansFor, toPortableText, hrefs }.
 * `hrefs` collects every link target the builder has turned into a mark.
 */
export function createPortableText() {
  let k = 0;
  const key = (p = "k") => `${p}${++k}`;
  const hrefs = new Set();

  /** `text with [a link](/path)` to a block's children and markDefs. */
  function spansFor(text) {
    const children = [];
    const markDefs = [];
    let cursor = 0;
    for (const m of text.matchAll(LINK_RE)) {
      if (m.index > cursor) {
        children.push({ _type: "span", _key: key("s"), text: text.slice(cursor, m.index), marks: [] });
      }
      const linkKey = key("link");
      const href = m[2];
      hrefs.add(href);
      markDefs.push({ _type: "link", _key: linkKey, href });
      children.push({ _type: "span", _key: key("s"), text: m[1], marks: [linkKey] });
      cursor = m.index + m[0].length;
    }
    if (cursor < text.length) {
      children.push({ _type: "span", _key: key("s"), text: text.slice(cursor), marks: [] });
    }
    if (children.length === 0) {
      children.push({ _type: "span", _key: key("s"), text, marks: [] });
    }
    return { children, markDefs };
  }

  /** Marker lines to Portable Text blocks. An unrecognized line aborts. */
  function toPortableText(src, keyPrefix = "b") {
    const blocks = [];
    for (const raw of src.trim().split("\n")) {
      const line = raw.trim();
      if (!line) continue;
      const m = line.match(/^(H2|H3|P|BULLET):\s*(.+)$/);
      if (!m) throw new Error(`Unparsed line: ${line.slice(0, 70)}`);
      const [, kind, text] = m;
      const { children, markDefs } = spansFor(text);
      const base = { _type: "block", _key: key(keyPrefix), markDefs, children };
      if (kind === "H2") blocks.push({ ...base, style: "h2" });
      else if (kind === "H3") blocks.push({ ...base, style: "h3" });
      else if (kind === "BULLET") blocks.push({ ...base, style: "normal", listItem: "bullet", level: 1 });
      else blocks.push({ ...base, style: "normal" });
    }
    return blocks;
  }

  return { key, spansFor, toPortableText, hrefs };
}

/**
 * Refuse to put a non-list block between two items of the same list.
 *
 * ArticleBody groups only consecutive list blocks, so a paragraph landing
 * between two bullets closes the list and the next bullet opens a second one.
 * The patch still succeeds and the body is still valid Portable Text; the damage
 * shows only in rendered HTML, which is why it is checked before writing. See
 * the holiday seed for the incident that added this check.
 */
export function assertDoesNotSplitList(slug, body, insertAt, block) {
  if (block.listItem) return;
  const before = body[insertAt - 1]?.listItem;
  const after = body[insertAt]?.listItem;
  if (before && after && before === after) {
    throw new Error(
      `${slug}: inserting at index ${insertAt} would land between two "${before}" ` +
        `list items (blocks ${insertAt - 1} and ${insertAt}), splitting one list into ` +
        `two on the rendered page. Anchor on the last item of the list, or on the ` +
        `block after it, rather than mid-list.`
    );
  }
}
