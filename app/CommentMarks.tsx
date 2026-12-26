// Comments on 1 card: the gestures that pick a part, the marks of the parts and the pins.
import { useViewport } from "@xyflow/react";
import { type MouseEvent, type PointerEvent, type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Anchor, Annotation } from "../shared/comments";
import type { Artifact, Box } from "../shared/model";
import { type Hit, labelOf, locate, pick } from "./anchors";
import { useComments } from "./Comments";

type Card = RefObject<HTMLElement | null>;
const point = (e: MouseEvent) => ({ x: e.clientX, y: e.clientY });

/** The host owns the gesture, also on the page shield. A stale hover response cannot open the editor. */
export function useParts(artifact: Artifact) {
  const { mode, editor, add, saving } = useComments();
  const card = useRef<HTMLElement>(null);
  const start = useRef<ReturnType<typeof point> | null>(null);
  const serial = useRef(0);
  const pendingClick = useRef(false);
  const [hover, setHover] = useState<Hit | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: invalidate probes on navigation/mode change
  useEffect(() => {
    setHover(null);
    return () => { serial.current++; pendingClick.current = false; };
  }, [artifact, mode, editor]);
  const clear = () => {
    if (!pendingClick.current) serial.current++;
    setHover(null);
  };
  const hit = async (e: MouseEvent, click: boolean, from?: ReturnType<typeof point>) => {
    if (!card.current || !(e.target instanceof Element)) return;
    const here = { card: card.current, artifact };
    pendingClick.current = click;
    const request = ++serial.current;
    const result = await pick(here, e.target, point(e), from);
    if (request !== serial.current || !here.card.isConnected) return;
    pendingClick.current = false;
    if (click) {
      if (result) add(here, result);
    } else setHover(result);
  };
  const handlers = !mode ? {} : {
    onPointerDownCapture(e: PointerEvent) {
      clear();
      start.current = point(e);
    },
    onPointerMove(e: PointerEvent) {
      if (editor || saving || pendingClick.current) return;
      if (e.buttons && !(artifact.kind === "page" && start.current)) return;
      void hit(e, false, e.buttons ? start.current ?? undefined : undefined);
    },
    onPointerLeave: clear,
    onScrollCapture: clear,
    onClickCapture(e: MouseEvent) {
      e.preventDefault();
      e.stopPropagation();
      if (saving) return;
      const p = start.current;
      start.current = null;
      const dragged = p && Math.hypot(p.x - e.clientX, p.y - e.clientY) > 2;
      void hit(e, true, dragged ? p : undefined);
    },
  };
  return { card, mode, handlers, hover };
}

function Outline({ hit, hover = false, pin }: { hit: Hit; hover?: boolean; pin?: number }) {
  const words = hit.anchor.kind === "words";
  const pad = words ? 0 : hover ? 6 : 4;
  return <>
    {hit.boxes.map((b, i) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: one static highlight per line of a range
      <div key={i} data-mark={pin} className={words ? "p-word-mark" : hover ? "p-part-hover" : "p-part-box"}
        style={{ left: b.x - pad, top: b.y - pad, width: b.w + pad * 2, height: b.h + pad * 2 }}>
        {hover && !words && i === 0 && <span>{labelOf(hit.anchor)}</span>}
      </div>
    ))}
  </>;
}

type Props = { card: Card; artifact: Artifact };
/** Where the part is now: again after each load, resize and scroll. `found` has to stay the same function. */
function useBoxes({ card, artifact }: Props, anchor: Anchor, found?: (hit: Hit | null | undefined) => void) {
  const [boxes, setBoxes] = useState<Box[] | null | undefined>();
  useLayoutEffect(() => {
    const node = card.current;
    if (!node) return;
    let request = 0;
    const measure = () => {
      const current = ++request;
      void locate({ card: node, artifact }, anchor).then((next) => {
        if (current !== request) return;
        found?.(next);
        setBoxes(next ? next.boxes : next);
      });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    const inner = node.querySelector(".p-text,.p-table,.p-note-text,.p-frame");
    if (inner) observer.observe(inner);
    node.addEventListener("load", measure, true);
    node.addEventListener("loadedmetadata", measure, true);
    node.addEventListener("scroll", measure, true);
    return () => {
      request++;
      found?.(null);
      observer.disconnect();
      node.removeEventListener("load", measure, true);
      node.removeEventListener("loadedmetadata", measure, true);
      node.removeEventListener("scroll", measure, true);
    };
  }, [card, artifact, anchor, found]);
  return boxes;
}

/** The part of a comment that is being written. */
function Preview({ hit, ...at }: Props & { hit: Hit }) {
  const boxes = useBoxes(at, hit.anchor);
  return <Outline hit={{ ...hit, boxes: boxes ?? hit.boxes }} />;
}

function Pin({ card, artifact, comment, index }: Props & { comment: Annotation; index: number }) {
  const { edit, locations } = useComments();
  const { zoom } = useViewport();
  const { anchor, n, state, text, id, seq } = comment;
  const boxes = useBoxes({ card, artifact }, anchor, useCallback((hit: Hit | null | undefined) => {
    if (hit && state === "draft") locations.current.set(id, { id, seq, anchor: hit.anchor });
    else locations.current.delete(id);
  }, [locations, id, seq, state]));

  const done = state === "done";
  const reason = boxes === null ? "the part changed" : boxes === undefined ? "page does not respond" : !boxes.length ? "out of view" : "";
  const title = reason ? `${reason}: ${text}` : text;
  const status = done ? `${comment.seen ? "Read" : "Unread"}, ${comment.changed ? "changed" : "answer"}` : state;
  const first = boxes?.[0], last = boxes?.at(-1);
  const words = anchor.kind === "words";
  const left = last && !words ? last.x + last.w - 6 / zoom : (card.current?.offsetWidth ?? 0) - (12 + (first ? 0 : index * 24)) / zoom;
  const top = first ? (words ? first.y + first.h / 2 - 12 / zoom : first.y - 16 / zoom) : -8 / zoom;
  return <>
    {!done && boxes && <Outline pin={id} hit={{ anchor, boxes }} />}
    <button type="button" className="p-pin nodrag nopan" data-pin={id} data-state={state}
      aria-label={`Comment ${n}: ${status}, ${title}`} title={title} aria-haspopup="dialog"
      data-seen={comment.seen || undefined} data-changed={comment.changed || undefined}
      style={{ left, top, transform: `scale(${1 / zoom})` }}
      onClick={(e) => {
        e.stopPropagation();
        edit(comment, e.currentTarget);
      }}>
      {done ? comment.changed ? "✓" : "…" : n}
    </button>
  </>;
}

export function CommentMarks({ card, artifact, hover }: Props & { hover: Hit | null }) {
  const { editor, comments, mode } = useComments();
  const preview = editor?.artifactId === artifact.id && !editor.comment ? editor.preview : null;
  return <>
    {comments.filter((c) => c.artifactId === artifact.id).map((comment, index) =>
      <Pin key={comment.id} card={card} artifact={artifact} comment={comment} index={index} />)}
    {preview && <Preview card={card} artifact={artifact} hit={preview} />}
    {mode && hover && !editor && <Outline hit={hover} hover />}
  </>;
}
