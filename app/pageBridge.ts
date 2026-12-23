// Questions to the probe in an untrusted page. An answer counts only from the right frame, for this request and in this shape.
import { z } from "zod";
import type { Anchor } from "../shared/comments";
import { QUOTE_MAX } from "../shared/comments";
import type { Box } from "../shared/model";

const prefix = "canvas-mode:part:";
const coord = z.number().finite().min(-1e6).max(1e6);
const reply = z.object({
  id: z.string().max(64), label: z.string().min(1).max(120), quote: z.string().max(QUOTE_MAX),
  tag: z.string().min(1).max(64).optional(), key: z.string().min(1).max(256), start: z.int().nonnegative().optional(),
  rects: z.array(z.object({ x: coord, y: coord, w: coord.positive(), h: coord.positive() })).max(32),
});
const response = z.union([reply, z.object({ id: z.string().max(64), missing: z.literal(true) })]);
type Reply = z.infer<typeof reply>;
type Point = { x: number; y: number };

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

/** A response can describe an existing pointer gesture. It cannot initiate one, supply comment text, or send. */
export function probe(frame: HTMLIFrameElement, to: Point, from?: Point, saved?: Anchor, changed = false): Promise<Reply | null | undefined> {
  const source = innerWindow(frame);
  if (!source) return Promise.resolve(undefined);
  const id = crypto.randomUUID();
  return new Promise((resolve) => {
    const finish = (result: Reply | null | undefined) => {
      clearTimeout(timer);
      window.removeEventListener("message", receive);
      resolve(result);
    };
    const receive = (e: MessageEvent) => {
      if (e.source !== source || source !== innerWindow(frame) || typeof e.data !== "string" ||
          e.data.length > 8192 || !e.data.startsWith(prefix)) return;
      let raw: unknown;
      try {
        raw = JSON.parse(e.data.slice(prefix.length));
      } catch {
        return;
      }
      const parsed = response.safeParse(raw);
      if (!parsed.success || parsed.data.id !== id) return;
      const hit = parsed.data;
      if ("missing" in hit) return finish(null);
      if (saved && (saved.kind === "words") !== (hit.start !== undefined)) return;
      if (saved && hit.quote !== saved.quote) return;
      if (!from && !saved && hit.start !== undefined) return finish(null);
      const rects = hit.rects.map((b) => clipped(b, frame)).filter((b) => b.w > 0 && b.h > 0);
      if (!saved && !rects.some((r) => {
        const at = from ?? to;
        return at.x >= r.x - 6 && at.x <= r.x + r.w + 6 && at.y >= r.y - 6 && at.y <= r.y + r.h + 6;
      })) return finish(null);
      finish({ ...hit, rects });
    };
    const timer = window.setTimeout(() => finish(undefined), 200);
    window.addEventListener("message", receive);
    source.postMessage({ type: "canvas-mode:probe", id, ...to, from, key: saved?.key, start: saved?.start,
      tag: saved?.tag, quote: saved?.quote, changed }, "*");
  });
}
