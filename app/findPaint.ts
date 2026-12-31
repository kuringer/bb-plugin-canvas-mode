// The words found on the cards of the open surface: paints all of them, and brings the current one into view inside its card.
import { type Artifact, type Box, HEAD_H, type Kind } from "../shared/model";
import { LINE, pageText, type Read } from "../shared/pageText";
import type { Place } from "./findCamera";
import type { Hit } from "./findText";
import { clearPage, showInPage, type Words } from "./pageBridge";

const HIT = "canvas-mode-hit", NOW = "canvas-mode-now";
/** A card far away does not need more of them. */
const PAGE_HITS = 200;
const tools = pageText(document);
const words = (h: Hit): Words => [h.start, h.part.text.slice(h.start, h.end)];

export type Painter = ReturnType<typeof painter>;
export function painter(root: HTMLElement) {
  /** What was scrolled or opened inside of the cards, and the way back. */
  const moved = new Map<Element, () => void>();
  const reads = new WeakMap<Element, Read>();
  /** Pages with paint in them. */
  const pages = new Map<HTMLIFrameElement, { key: string; list: Words[] }>();
  /** The page that has the current hit. */
  let nowIn: HTMLIFrameElement | null = null;
  let pageMoved = false;
  const nodeOf = (id: string) => root.querySelector<HTMLElement>(`.react-flow__node[data-id="${CSS.escape(id)}"]`);
  const frameOf = (id: string) => nodeOf(id)?.querySelector<HTMLIFrameElement>("article .p-frame") ?? null;

  /** The element whose text is the text of the hit. A page and a chart have none here. */
  function bodyOf(h: Hit): HTMLElement | null {
    if (h.part.in === "arrow") return [...root.querySelectorAll<HTMLElement>(".p-link-words")].find((e) => e.dataset.link === h.doc.key) ?? null;
    const node = nodeOf(h.doc.id);
    if (h.part.in === "title") return node?.querySelector<HTMLElement>(".p-head h3,.p-folder-name > span") ?? null;
    if (h.part.in === "comment") return node?.querySelector<HTMLElement>(`[data-pin="${h.part.ref}"]`) ?? null;
    return node?.querySelector<HTMLElement>(".p-note-text,.p-text,.p-table") ?? null;
  }
  function readOf(el: Element, fresh = false) {
    const old = fresh ? undefined : reads.get(el);
    // React may have put other words into the same element.
    if (old?.nodes.every(({ node, at }) => node.isConnected && old.text.startsWith(node.data, at))) return old;
    const now = tools.read(el);
    reads.set(el, now);
    return now;
  }
  function rangeIn(h: Hit): Range | null {
    const el = h.part.in === "comment" ? null : bodyOf(h);
    if (!el) return null;
    const read = readOf(el), [start, said] = words(h);
    const at = tools.near(read.text, said, start);
    return at < 0 ? null : tools.rangeOf(read, at, at + said.length);
  }

  /** Every hit but those in pages is painted at once; a page paints its own. */
  function paint(hits: readonly Hit[], cards: ReadonlyMap<string, Artifact>) {
    const ranges: StaticRange[] = [];
    const inPages = new Map<HTMLIFrameElement, { n: number; list: Words[] }>();
    const checked = new Map<Element, Read>();
    for (const h of hits) {
      if (h.part.in === "comment") continue;
      const card = cards.get(h.doc.id);
      if (h.part.in === "text" && card?.kind === "page") {
        const frame = frameOf(h.doc.id);
        if (!frame) continue;
        const its = inPages.get(frame) ?? { n: card.n, list: [] };
        if (its.list.length < PAGE_HITS) its.list.push(words(h));
        inPages.set(frame, its);
        continue;
      }
      const el = bodyOf(h);
      if (!el) continue;
      const read = checked.get(el) ?? readOf(el);
      checked.set(el, read);
      const [start, said] = words(h);
      const at = tools.near(read.text, said, start);
      const ends = at < 0 ? null : tools.ends(read, at, at + said.length);
      if (ends) ranges.push(new StaticRange(ends));
    }
    CSS.highlights.set(HIT, new Highlight(...ranges));
    for (const frame of pages.keys()) if (!inPages.has(frame)) { clearPage(frame, "clear"); pages.delete(frame); }
    for (const [frame, { n, list }] of inPages) {
      const key = n + JSON.stringify(list);
      if (pages.get(frame)?.key === key) continue;
      const mine = { key, list };
      pages.set(frame, mine);
      void inPage(frame, mine);
    }
  }
  /** A page that is still loading does not answer. */
  async function inPage(frame: HTMLIFrameElement, mine: { list: Words[] }) {
    for (let tries = 0; tries < 8 && frame.isConnected && pages.get(frame) === mine; tries++) {
      if (await showInPage(frame, mine.list, null)) return;
      await new Promise((done) => setTimeout(done, 200));
    }
  }

  /** From the corner of the card, so the boxes stay right while it is dragged. Measured on the screen: the view may be on its way. */
  const onCard = (node: HTMLElement, b: Box): Box => {
    const r = node.getBoundingClientRect(), scale = r.width / node.offsetWidth || 1;
    return { x: (b.x - r.x) / scale, y: (b.y - r.y) / scale, w: b.w / scale, h: b.h / scale };
  };
  const plotOf = (h: Hit) => {
    const label = h.part.text.slice(0, h.start).split(LINE).length - 1;
    return [...(nodeOf(h.doc.id)?.querySelectorAll<SVGElement>("[data-plot]") ?? [])].find((e) => JSON.parse(e.dataset.plot ?? "[]")[1] === label);
  };
  /** Where the hit is now. `reveal` = scrolls to it inside of its card. null = it is not there any more, undefined = not drawn yet. */
  async function locate(h: Hit, kind: Kind, reveal: boolean): Promise<Place | null | undefined> {
    const frame = h.part.in === "text" && kind === "page" ? frameOf(h.doc.id) : null;
    CSS.highlights.delete(NOW);
    // Only 1 place is the current one.
    if (nowIn && nowIn !== frame) void showInPage(nowIn, pages.get(nowIn)?.list ?? [], null);
    nowIn = frame;
    const node = nodeOf(h.doc.id);
    if (!node) return undefined;
    if (h.part.in === "text" && kind === "page") {
      if (!frame) return undefined;
      if (!pages.has(frame)) pages.set(frame, { key: "", list: [words(h)] });
      const answer = await showInPage(frame, pages.get(frame)?.list ?? [], words(h));
      pageMoved ||= !!answer?.moved;
      return answer && { size: answer.size, boxes: answer.boxes.map((b) => ({ ...b, y: HEAD_H + b.y })) };
    }
    const el = h.part.in === "text" && kind === "chart" ? plotOf(h) : bodyOf(h);
    if (!el) return h.part.in === "arrow" ? undefined : null;
    if (h.part.in === "comment" || kind === "chart" && h.part.in === "text") {
      const r = el.getBoundingClientRect();
      return { size: 0, boxes: [onCard(node, { x: r.x, y: r.y, w: r.width, h: r.height })] };
    }
    const range = rangeIn(h);
    if (!range) return null;
    CSS.highlights.set(NOW, Object.assign(new Highlight(range), { priority: 1 }));
    const box = el.closest(".p-scroll") ?? el;
    if (reveal) tools.reveal(range, box, moved);
    // A long name is cut off with dots, but it is there.
    const boxes = tools.boxes(range, box);
    const r = el.getBoundingClientRect();
    return { size: tools.sizeOf(range), boxes: (boxes.length || h.part.in === "text" ? boxes : [{ x: r.x, y: r.y, w: r.width, h: r.height }]).map((b) => onCard(node, b)) };
  }

  return {
    paint, locate,
    /** The text of a drawn card with Markdown. */
    read(id: string) {
      const el = nodeOf(id)?.querySelector(".p-text");
      return el ? readOf(el, true).text : undefined;
    },
    frameOf,
    /** Something inside of a card is not where it was before the search. */
    strayed: () => pageMoved || moved.size > 0,
    /** Takes the paint away. The cards stay scrolled at what the user has found. */
    clear() {
      CSS.highlights.delete(HIT);
      CSS.highlights.delete(NOW);
      nowIn = null;
      for (const frame of pages.keys()) { clearPage(frame, "clear"); pages.set(frame, { key: "", list: [] }); }
    },
    /** The cards scroll where they were before the search. */
    back() {
      for (const put of moved.values()) put();
      moved.clear();
      pageMoved = false;
      for (const frame of pages.keys()) clearPage(frame, "back");
      pages.clear();
    },
    /** A new search: from now on the cards are where they should be. */
    forget() {
      moved.clear();
      pageMoved = false;
      for (const frame of pages.keys()) clearPage(frame, "forget");
      pages.clear();
    },
  };
}
