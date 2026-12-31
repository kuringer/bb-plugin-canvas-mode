// Questions to the probe in an untrusted page. An answer counts only from the right frame, for this request and in this shape.
import { z } from "zod";
import { type Anchor, QUOTE_MAX } from "../shared/comments";
import type { Box } from "../shared/model";
import { PAGE_TEXT_MAX } from "../shared/pageFind";

const PART = "canvas-mode:part:", FIND = "canvas-mode:find:";
const coord = z.number().finite().min(-1e6).max(1e6);
const reply = z.object({
  id: z.string().max(64), label: z.string().min(1).max(120), quote: z.string().max(QUOTE_MAX),
  tag: z.string().min(1).max(64).optional(), key: z.string().min(1).max(256), start: z.int().nonnegative().optional(),
  rects: z.array(z.object({ x: coord, y: coord, w: coord.positive(), h: coord.positive() })).max(32),
});
const response = z.union([reply, z.object({ id: z.string().max(64), missing: z.literal(true) })]);
type Reply = z.infer<typeof reply>;
export type Point = { x: number; y: number };

export function innerWindow(frame: HTMLIFrameElement) {
  // Cross-origin WindowProxy exposes numbered frames, not their documents.
  // Reading a missing index on a cross-origin frame throws while srcdoc is loading.
  const outer = frame.contentWindow;
  return outer?.length ? outer.frames[0] : undefined;
}

function clipped(box: Box, frame: HTMLIFrameElement) {
  const x = Math.max(0, box.x), y = Math.max(0, box.y);
  return { x, y, w: Math.min(frame.clientWidth, box.x + box.w) - x, h: Math.min(frame.clientHeight, box.y + box.h) - y };
}

/** 1 question, 1 answer. `take` = what the answer says, undefined = not an answer to this. A page that stays silent for `wait` ms gives undefined. */
function ask<S extends z.ZodType<{ id: string }>, R>(frame: HTMLIFrameElement, question: object, prefix: string, longest: number, wait: number, schema: S, take: (reply: z.infer<S>) => R | undefined): Promise<R | undefined> {
  const source = innerWindow(frame);
  if (!source) return Promise.resolve(undefined);
  const id = crypto.randomUUID();
  // Both scripts write the id first. A page may send megabytes: nothing is parsed before it is known to be the answer.
  const head = `${prefix}{"id":"${id}"`;
  return new Promise((resolve) => {
    const finish = (result: R | undefined) => {
      clearTimeout(timer);
      window.removeEventListener("message", receive);
      resolve(result);
    };
    const receive = (e: MessageEvent) => {
      if (e.source !== source || source !== innerWindow(frame) || typeof e.data !== "string" || e.data.length > longest || !e.data.startsWith(head)) return;
      let raw: unknown;
      try {
        raw = JSON.parse(e.data.slice(prefix.length));
      } catch {
        return;
      }
      const parsed = schema.safeParse(raw);
      if (!parsed.success || parsed.data.id !== id) return;
      const result = take(parsed.data);
      if (result !== undefined) finish(result);
    };
    const timer = window.setTimeout(() => finish(undefined), wait);
    window.addEventListener("message", receive);
    source.postMessage({ id, ...question }, "*");
  });
}

/** A response can describe an existing pointer gesture. It cannot initiate one, supply comment text, or send. */
export function probe(frame: HTMLIFrameElement, to: Point, from?: Point, saved?: Anchor, changed = false): Promise<Reply | null | undefined> {
  return ask(frame, { type: "canvas-mode:probe", ...to, from, key: saved?.key, start: saved?.start, tag: saved?.tag, quote: saved?.quote, changed }, PART, 8192, 200, response, (hit) => {
    if ("missing" in hit) return null;
    if (saved && ((saved.kind === "words") !== (hit.start !== undefined) || hit.quote !== saved.quote)) return;
    if (!from && !saved && hit.start !== undefined) return null;
    const rects = hit.rects.map((b) => clipped(b, frame)).filter((b) => b.w > 0 && b.h > 0);
    if (!saved && !rects.some((r) => {
      const at = from ?? to;
      return at.x >= r.x - 6 && at.x <= r.x + r.w + 6 && at.y >= r.y - 6 && at.y <= r.y + r.h + 6;
    })) return null;
    return { ...hit, rects };
  });
}

const id = z.string().max(64);
const textReply = z.object({ id, n: z.int().nonnegative(), text: z.string().max(PAGE_TEXT_MAX).optional() });
const boxesReply = z.object({ id, boxes: z.array(z.object({ x: coord, y: coord, w: coord.positive(), h: coord.positive() })).max(8).optional(), size: z.number().min(0).max(1000).optional(), moved: z.boolean().optional() });
/** A place in the text of the page and the words that are there. */
export type Words = [start: number, words: string];

/** What the page shows now: `text` is missing when nothing has changed since the reading `n`. undefined = it has not loaded yet or does not answer. */
export const readPage = (frame: HTMLIFrameElement, wait: number, n?: number) =>
  // Escaped, 1 character may take 6.
  ask(frame, { type: "canvas-mode:find", op: "read", n }, FIND, PAGE_TEXT_MAX * 6, wait, textReply, (r) => (r.text === undefined && r.n !== n ? undefined : { n: r.n, text: r.text }));
/** Paints the words and scrolls to `now`. `moved` = the page is not where it was before the search. No boxes = the words are not in view there. */
export const showInPage = (frame: HTMLIFrameElement, hits: Words[], now: Words | null) =>
  ask(frame, { type: "canvas-mode:find", op: "show", hits, now }, FIND, 8192, 400, boxesReply, ({ boxes = [], size = 0, moved = false }) =>
    ({ boxes: boxes.map((b) => clipped(b, frame)).filter((b) => b.w > 0 && b.h > 0), size, moved }));
/** Takes the paint away. "back" also scrolls the page where it was, "forget" keeps it where it is for good. */
export const clearPage = (frame: HTMLIFrameElement, op: "clear" | "back" | "forget") => {
  innerWindow(frame)?.postMessage({ type: "canvas-mode:find", op }, "*");
};
