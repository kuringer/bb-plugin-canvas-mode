// The place of a comment: what lies under the pointer, its address and quote, and finding it again after a change.
import { type Anchor, QUOTE_MAX } from "../shared/comments";
import type { Artifact, Box } from "../shared/model";
import { audioTime } from "./Audio";
import { type Point, probe } from "./pageBridge";

export type Hit = { anchor: Anchor; boxes: Box[] };
export type Location = { card: HTMLElement; artifact: Artifact };
const blocks = "li,h1,h2,h3,h4,h5,h6,p,pre";
const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const excerpt = (e: Element) => clean(e.textContent ?? "").slice(0, QUOTE_MAX);
const percent = (n: number) => Math.min(100, Math.max(0, Math.round(n * 1000) / 10));
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
export const labelOf = (a: Anchor) => {
  const q = clean(a.quote);
  return a.kind === "words" ? `“${q.length > 60 ? `${q.slice(0, 59)}…` : q}”` : a.label;
};

/** All marks use card-local, unscaled CSS pixels. Only the picture itself (not letterboxing) counts for %. */
export function geometry(card: HTMLElement) {
  const r = card.getBoundingClientRect();
  const zoom = r.width / card.offsetWidth || 1;
  const local = (rect: DOMRect): Box => ({ x: (rect.left - r.left) / zoom, y: (rect.top - r.top) / zoom, w: rect.width / zoom, h: rect.height / zoom });
  const image = card.querySelector("img.p-image,video.p-video");
  const area = local((image ?? card.querySelector(".p-wave") ?? card.querySelector(".p-frame,.p-body") ?? card).getBoundingClientRect());
  const [width, height] = image instanceof HTMLImageElement ? [image.naturalWidth, image.naturalHeight] : image instanceof HTMLVideoElement ? [image.videoWidth, image.videoHeight] : [0, 0];
  if (width) {
    const fit = Math.min(area.w / width, area.h / height);
    const w = fit * width, h = fit * height;
    area.x += (area.w - w) / 2;
    area.y += (area.h - h) / 2;
    area.w = w;
    area.h = h;
  }
  const point = (p: Point) => ({ x: (p.x - r.left) / zoom - area.x, y: (p.y - r.top) / zoom - area.y });
  const frame = local((card.querySelector(".p-body") ?? card).getBoundingClientRect());
  /** Not in the part of a close picture that is on the screen. */
  const seen = (b: Box) => { const x = b.x + b.w / 2 - frame.x, y = b.y + b.h / 2 - frame.y; return x > -1 && y > -1 && x < frame.w + 1 && y < frame.h + 1; };
  const dot = (a: Point) => [{ x: area.x + area.w * a.x / 100 - 3, y: area.y + area.h * a.y / 100 - 3, w: 6, h: 6 }];
  const boxes = (el: Element | Range) => {
    const rects = el instanceof Range ? Array.from(el.getClientRects()).slice(0, 32) : [el.getBoundingClientRect()];
    return rects.map(local).map((b) => {
      const x = Math.max(area.x, b.x), y = Math.max(area.y, b.y);
      return { x, y, w: Math.min(area.x + area.w, b.x + b.w) - x, h: Math.min(area.y + area.h, b.y + b.h) - y };
    }).filter((b) => b.w > 0 && b.h > 0);
  };
  const pageBoxes = (rs: Box[]) => rs.map((b) => ({ ...b, x: b.x + area.x, y: b.y + area.y }));
  return { area, point, dot, boxes, pageBoxes, seen, zoom };
}

function words(root: Element, anchor: Anchor, changed = false) {
  const text = root.textContent ?? "";
  let start = anchor.start ?? 0;
  if (!anchor.quote) return null;
  if (changed || !text.startsWith(anchor.quote, start)) {
    start = text.indexOf(anchor.quote);
    if (start < 0 || text.lastIndexOf(anchor.quote) !== start) return null;
  }
  const range = document.createRange();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let at = 0;
  while (walker.nextNode()) {
    const t = walker.currentNode;
    const end = at + (t.textContent?.length ?? 0);
    if (at <= start && start < end) range.setStart(t, start - at);
    if (end >= start + anchor.quote.length) {
      range.setEnd(t, start + anchor.quote.length - at);
      return { range, start };
    }
    at = end;
  }
  return null;
}

function describe(card: HTMLElement, target: Element) {
  const el = target.closest<HTMLElement>(".p-note-text,td,th,[data-plot],li,h1,h2,h3,h4,h5,h6,p,pre");
  if (!el || !card.contains(el)) return;
  if (card.matches(".p-note")) return { el, kind: "note", key: "note", label: "Note" } as const;
  if (el.dataset.plot) return { el, kind: "chart", key: el.dataset.plot, label: el.dataset.label ?? "Chart" } as const;
  if (el instanceof HTMLTableCellElement && el.parentElement instanceof HTMLTableRowElement) {
    const row = el.parentElement.rowIndex, column = el.cellIndex;
    const table = el.closest("table");
    if (!table) return;
    const title = table.tHead?.rows[0]?.cells[column]?.textContent;
    const index = Array.from(card.querySelectorAll("table")).indexOf(table);
    const key = table.matches(".p-table") ? `${row}:${column}` : `${row}:${column}:${index}`;
    return { el, kind: "cell", key, label: `Column ${title || column + 1}${row ? `, row ${row}` : ""}` } as const;
  }
  if (!el.closest(".p-text")) return;
  const block = el.closest("li") ?? el;
  const index = Array.from(card.querySelectorAll(`.p-text ${block.localName}`)).indexOf(block) + 1;
  const label = block.matches("li") ? `Item ${index}` : block.matches("p") ? `Paragraph ${index}` : block.matches("pre") ? "Code" : "Heading";
  return { el: block, kind: "block", key: `${block.localName}:${index}`, label } as const;
}

export async function pick({ card, artifact }: Location, target: Element, to: Point, from?: Point): Promise<Hit | null> {
  const g = geometry(card);
  const p = g.point(to);
  const x = percent(p.x / g.area.w), y = percent(p.y / g.area.h);
  const base = { x, y, rev: artifact.rev };
  const frame = card.querySelector<HTMLIFrameElement>(".p-frame");
  if (artifact.kind === "audio" && target.matches(".p-shield")) {
    const player = card.querySelector("audio");
    if (!player || !Number.isFinite(player.duration) || !player.duration) return null;
    // On the waveform pick the indicated moment; elsewhere use the paused playhead.
    const over = p.x >= 0 && p.x <= g.area.w && p.y >= 0 && p.y <= g.area.h;
    const time = over ? player.duration * p.x / g.area.w : player.currentTime;
    const at = { x: percent(time / player.duration), y: 50 };
    return { anchor: { ...at, rev: artifact.rev, kind: "point", key: "", label: `Sound at ${audioTime(time)}`, quote: "" }, boxes: g.dot(at) };
  }
  if (frame || artifact.kind === "image" || artifact.kind === "video") {
    if (!target.matches(".p-shield,.p-image")) return null;
    if (frame) {
      const reply = await probe(frame, p, from && g.point(from));
      if (reply) {
        const { key, quote, label, start, rects, tag } = reply;
        // bb refuses an undefined field in an RPC input, so optional fields are left out.
        const anchor: Anchor = { ...base, key, quote, label, ...(tag && { tag }), kind: "element" };
        if (start !== undefined && quote.trim()) return { anchor: { ...anchor, kind: "words", start }, boxes: g.pageBoxes(rects) };
        return { anchor, boxes: g.pageBoxes(rects) };
      }
    }
    const video = card.querySelector<HTMLVideoElement>("video.p-video");
    const moment = video && clock(video.currentTime);
    return { anchor: { ...base, kind: "point", key: "", label: `Point ${x}%, ${y}%${moment ? ` at ${moment}` : ""}`, quote: "" }, boxes: g.dot(base) };
  }
  const root = card.querySelector(".p-text,.p-note-text");
  const selection = from && window.getSelection();
  if (root && selection?.rangeCount && !selection.isCollapsed) {
    const range = selection.getRangeAt(0);
    if (root.contains(range.commonAncestorContainer) && range.toString().trim()) {
      const before = document.createRange();
      before.selectNodeContents(root);
      before.setEnd(range.startContainer, range.startOffset);
      const anchor: Anchor = { ...base, key: "text", label: "Words", kind: "words", quote: range.toString().slice(0, QUOTE_MAX), start: before.toString().length };
      return { anchor, boxes: g.boxes(words(root, anchor)?.range ?? range) };
    }
  }
  const part = describe(card, target);
  if (!part) return null;
  const { el, kind, key, label } = part;
  return { anchor: { ...base, kind, key, label: label.slice(0, 120), quote: excerpt(el) }, boxes: g.boxes(kind === "note" ? card : el) };
}

/** null = missing, undefined = no probe response, empty boxes = outside the viewport. */
export async function locate({ card, artifact }: Location, anchor: Anchor): Promise<Hit | null | undefined> {
  const g = geometry(card);
  const rev = artifact.rev;
  const changed = rev !== anchor.rev;
  if (changed && !anchor.quote.trim()) return null;
  if (anchor.kind === "point") return changed ? null : { anchor, boxes: g.dot(anchor).filter(g.seen) };
  const frame = card.querySelector<HTMLIFrameElement>(".p-frame");
  if (frame) {
    const reply = await probe(frame, { x: 0, y: 0 }, undefined, anchor, changed);
    if (!reply) return reply;
    const { key, tag, label, start, rects } = reply;
    return { anchor: { ...anchor, rev, key, label, ...(tag && { tag }), ...(start !== undefined && { start }) }, boxes: g.pageBoxes(rects) };
  }
  const root = card.querySelector(".p-text,.p-note-text");
  if (anchor.kind === "words") {
    const found = root && words(root, anchor, changed);
    return found ? { anchor: { ...anchor, rev, start: found.start }, boxes: g.boxes(found.range) } : null;
  }
  if (anchor.kind === "note") return root && (!changed || excerpt(root) === anchor.quote)
    ? { anchor: { ...anchor, rev }, boxes: g.boxes(card) } : null;

  // Ordinal addresses shift on insertion. Never silently pick the first of several equal quotes.
  let byQuote = changed;
  let items: Element[];
  let item: Element | undefined;
  if (anchor.kind === "block") {
    const [tag, index] = anchor.key.split(":");
    items = Array.from(root?.querySelectorAll(blocks) ?? []).filter((el) => el.localName === tag);
    item = items[Number(index) - 1];
  } else if (anchor.kind === "cell") {
    const [row, col, index] = anchor.key.split(":").map(Number);
    if (row === undefined || col === undefined) return null;
    // Older Markdown addresses omit the table number. Only a unique quote can recover it.
    byQuote ||= index === undefined && artifact.kind === "text";
    items = byQuote ? Array.from(card.querySelectorAll(row ? "table td" : "table th")) : [];
    item = card.querySelectorAll("table")[index ?? 0]?.rows[row]?.cells[col];
  } else {
    items = Array.from(card.querySelectorAll<SVGElement>("[data-plot]"));
    item = items.find((el) => el.getAttribute("data-plot") === anchor.key);
  }
  if (byQuote) {
    if (!anchor.quote.trim()) return null;
    const matches = items.filter((el) => excerpt(el) === anchor.quote);
    item = matches.length === 1 ? matches[0] : undefined;
  }
  const part = item && describe(card, item);
  if (!part || part.kind !== anchor.kind) return null;
  return { anchor: { ...anchor, rev, key: part.key, label: part.label.slice(0, 120) }, boxes: g.boxes(part.el) };
}
