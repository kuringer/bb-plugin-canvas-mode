// The words on the screen: reads them, scrolls to them and paints them. The same function works on the cards of the host and,
// as a string, inside an untrusted page. That is why it must stand alone: no imports, nothing from this module.
import type { Box } from "./model";

/** Between 2 blocks of a text and between 2 cells of a row. No text has them and no query matches them. */
export const LINE = String.fromCharCode(30), CELL = String.fromCharCode(31);
/** `at` = where the text of the node starts in `text`. */
export type Read = { text: string; nodes: { node: Text; at: number }[] };
type Moved = Map<Element, () => void>;

export function pageText(doc: Document) {
  // Not as raw characters: this source goes through an HTML parser.
  const LINE = String.fromCharCode(30), CELL = String.fromCharCode(31);
  const skipped = new Set(["script", "style", "noscript", "template", "textarea", "select", "iframe", "object", "title", "desc"]);
  const inline = new Set("a abbr b bdi bdo big cite code del dfn em font i ins kbd label mark q s samp small span strong sub sup time tt u var wbr".split(" "));
  const styleOf = (el: Element) => (doc.defaultView as Window).getComputedStyle(el);
  /** A document that is only parsed has no styles: there the name of the tag decides. */
  const displayOf = (el: Element) => doc.defaultView ? styleOf(el).display
    : el.hasAttribute("hidden") ? "none" : inline.has(el.localName) ? "inline" : el.localName === "td" || el.localName === "th" ? "table-cell" : "block";

  /** Everything under `root` that is drawn. Words split by tags stay whole, blocks stay apart. */
  function read(root: Element): Read {
    const nodes: Read["nodes"] = [];
    let text = "", gap = "";
    const walk = (el: Element) => {
      for (let child = el.firstChild; child; child = child.nextSibling) {
        if (child.nodeType === 3) {
          const node = child as Text;
          if (!node.data || ((gap || !text) && !node.data.trim())) continue;
          if (text) text += gap;
          gap = "";
          nodes.push({ node, at: text.length });
          text += node.data;
        } else if (child.nodeType === 1) {
          const inner = child as Element;
          if (inner.localName === "br") { if (text && !gap) text += "\n"; continue; }
          if (skipped.has(inner.localName)) continue;
          const display = displayOf(inner);
          if (display === "none") continue;
          const edge = display === "inline" || display === "contents" ? "" : display === "table-cell" || display.startsWith("inline") ? CELL : LINE;
          if (edge && gap !== LINE) gap = edge;
          walk(inner);
          if (edge && gap !== LINE) gap = edge;
        }
      }
    };
    walk(root);
    return { text, nodes };
  }

  /** Where the quote is now: the closest one to where it was. -1 = nowhere. */
  function near(text: string, quote: string, start: number) {
    if (!quote) return -1;
    if (text.startsWith(quote, start)) return start;
    const after = text.indexOf(quote, start), before = text.lastIndexOf(quote, start);
    return after < 0 || (before >= 0 && start - before <= after - start) ? before : after;
  }

  /** Ends of a part of the text in the DOM, null when the DOM has changed since `read`. */
  function ends({ nodes }: Read, from: number, to: number) {
    const find = (i: number) => {
      let lo = 0, hi = nodes.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if ((nodes[mid]?.at ?? 0) <= i) lo = mid;
        else hi = mid - 1;
      }
      return nodes[lo];
    };
    const a = find(from), b = find(to - 1);
    if (!a || !b || !a.node.isConnected || !b.node.isConnected || from - a.at > a.node.length || to - b.at > b.node.length) return null;
    return { startContainer: a.node, startOffset: from - a.at, endContainer: b.node, endOffset: to - b.at };
  }

  function rangeOf(from: Read, start: number, end: number) {
    const e = ends(from, start, end);
    if (!e) return null;
    const r = doc.createRange();
    r.setStart(e.startContainer, e.startOffset);
    r.setEnd(e.endContainer, e.endOffset);
    return r;
  }

  /** Scrolls what lies between the words and `root`, and only when they are out of view or at the edge. `moved` = the way back. */
  function reveal(range: Range, root: Element, moved: Moved) {
    const top = doc.documentElement;
    const within: Element[] = [];
    for (let el = range.startContainer.parentElement; el; el = el === root ? null : el.parentElement) within.push(el);
    for (const el of within) {
      if (el.localName !== "details" || (el as HTMLDetailsElement).open) continue;
      moved.set(el, () => { (el as HTMLDetailsElement).open = false; });
      (el as HTMLDetailsElement).open = true;
    }
    for (const el of within) {
      const { overflowX, overflowY } = styleOf(el);
      // A page that shuts its scrolling would stay moved with no way back for the user.
      const shut = el === top && [overflowX, overflowY, doc.body && styleOf(doc.body).overflowY].some((v) => v === "hidden" || v === "clip");
      if (shut || (el !== top && !/auto|scroll/.test(overflowX + overflowY))) continue;
      const box = el === top ? { left: 0, top: 0, width: el.clientWidth } : el.getBoundingClientRect();
      // The canvas may show the card smaller than it is.
      const scale = el === top ? 1 : box.width / (el as HTMLElement).offsetWidth || 1;
      const r = range.getBoundingClientRect();
      const x = (r.left - box.left) / scale, y = (r.top - box.top) / scale, w = r.width / scale, h = r.height / scale;
      const left = x < 8 || x + w > el.clientWidth - 8 ? x - el.clientWidth * 0.3 : 0;
      const down = y < 40 || y + h > el.clientHeight - 24 ? y - el.clientHeight * 0.4 : 0;
      if (!left && !down) continue;
      if (!moved.has(el)) {
        const { scrollLeft, scrollTop } = el;
        moved.set(el, () => el.scrollTo({ left: scrollLeft, top: scrollTop, behavior: "instant" }));
      }
      el.scrollBy({ left, top: down, behavior: "instant" });
    }
  }

  /** The lines of the words that `root` does not cut off, px of the window. None = hidden. */
  function boxes(range: Range, root: Element): Box[] {
    const top = doc.documentElement, page = root === top;
    let [x1, y1, x2, y2] = page ? [0, 0, top.clientWidth, top.clientHeight] : [-Infinity, -Infinity, Infinity, Infinity];
    for (let el = range.startContainer.parentElement; el && el !== top && !(page && el === doc.body); el = el === root ? null : el.parentElement) {
      if (styleOf(el).overflowY === "visible") continue;
      const b = el.getBoundingClientRect();
      [x1, y1, x2, y2] = [Math.max(x1, b.left), Math.max(y1, b.top), Math.min(x2, b.right), Math.min(y2, b.bottom)];
    }
    const lines: Box[] = [];
    for (const r of Array.from(range.getClientRects())) {
      const x = Math.max(x1, r.left), y = Math.max(y1, r.top);
      const w = Math.min(x2, r.right) - x, h = Math.min(y2, r.bottom) - y;
      if (w <= 0 || h <= 0) continue;
      const last = lines.at(-1);
      // Words split by tags give more boxes on 1 line.
      if (last && Math.abs(last.y - y) < h / 2) {
        const end = Math.max(last.x + last.w, x + w), low = Math.max(last.y + last.h, y + h);
        last.x = Math.min(last.x, x);
        last.y = Math.min(last.y, y);
        last.w = end - last.x;
        last.h = low - last.y;
      } else if (lines.length < 8) lines.push({ x, y, w, h });
    }
    return lines;
  }
  const sizeOf = (range: Range) => Number.parseFloat(styleOf(range.startContainer.parentElement as Element).fontSize) || 14;
  return { read, near, ends, rangeOf, reveal, boxes, sizeOf };
}
