// Marking many cards: a frame drawn over them, or a click. In the Select mode each one starts a new selection, Shift
// adds to it or takes out, with the mode or without. A finger has no Shift, so in the mode it always adds.
// React Flow's own frame takes only cards that fit in whole, and leaves a box over the cards that eats the next click.
import { useReactFlow, type XYPosition } from "@xyflow/react";
import { type Dispatch, type MouseEvent, type RefObject, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import type { ArtifactNode } from "./nodes";

type Rect = { x: number; y: number; w: number; h: number };
type Card = Pick<ArtifactNode, "id" | "position" | "width" | "height">;
/** A smaller move is a click. */
const THRESHOLD = 4;
/** So close to the edge the canvas starts to move, at most this fast (px per frame). */
const EDGE = 36;
const SPEED = 16;

export const rectOf = (a: XYPosition, b: XYPosition): Rect => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });
/** Cards the frame touches. */
export const touched = (cards: readonly Card[], r: Rect) => cards
  .filter(({ position: { x, y }, width = 0, height = 0 }) => x < r.x + r.w && x + width > r.x && y < r.y + r.h && y + height > r.y)
  .map((n) => n.id);
/** How far the canvas moves in 1 frame: > 0 at the start of the axis, < 0 at its end. */
export function edgePan(at: number, from: number, to: number) {
  const pull = (distance: number) => Math.min(1, Math.max(0, EDGE - distance) / EDGE) * SPEED;
  return pull(at - from) - pull(to - at);
}

type Options = {
  root: RefObject<HTMLElement | null>;
  nodes: readonly ArtifactNode[];
  setNodes: Dispatch<SetStateAction<ArtifactNode[]>>;
  handsOn: RefObject<number>;
  surface: RefObject<string | null>;
  /** The comment mode has its own clicks. */
  commenting: boolean;
  /** The full view covers the canvas. */
  off: boolean;
  /** The frame starts: a note or a name that is open closes. */
  onStart(): void;
};

export function useSelect({ root, nodes, setNodes, handsOn, surface, commenting, off: covered, onStart }: Options) {
  const flow = useReactFlow<ArtifactNode>();
  /** The Select mode. */
  const [mode, setMode] = useState(false);
  // Two modes of a click cannot be on at once.
  if (mode && commenting) setMode(false);
  const off = covered || commenting;
  const modeRef = useRef(mode);
  modeRef.current = mode;
  /** The frame is on the screen: a wheel moves the canvas, not a card. */
  const [drawing, setDrawing] = useState(false);
  /** The drawn frame. */
  const box = useRef<HTMLDivElement>(null);
  /** The last press was a finger. */
  const finger = useRef(false);
  const start = useRef(onStart);
  start.current = onStart;
  const selected = nodes.filter((n) => n.selected);
  const mark = useCallback((is: (n: ArtifactNode) => boolean) => setNodes((prev) => (prev.every((n) => !!n.selected === is(n)) ? prev : prev.map((n) => (!!n.selected === is(n) ? n : { ...n, selected: is(n) })))), [setNodes]);
  /** The arrow keys move the marked cards from a card that has the focus. React Flow would move the view to a card off the screen. */
  const focus = useCallback((ids: ReadonlySet<string>, first?: string) => {
    const el = root.current;
    if (!el) return;
    const area = el.getBoundingClientRect();
    const seen = Array.from(el.querySelectorAll<HTMLElement>(".react-flow__node")).filter((n) => {
      const r = n.getBoundingClientRect();
      return ids.has(n.dataset.id ?? "") && r.right > area.left && r.left < area.right && r.bottom > area.top && r.top < area.bottom;
    });
    (seen.find((n) => n.dataset.id === first) ?? seen[0] ?? el).focus({ preventScroll: true });
  }, [root]);
  /** Only a press on a card that was already marked does something here: React Flow and the frame leave it as it is. */
  const click = (e: MouseEvent, node: ArtifactNode) => {
    if (!node.selected || e.metaKey || e.ctrlKey || e.shiftKey || commenting) return;
    if (mode && finger.current) {
      mark((n) => n.id !== node.id && !!n.selected);
      focus(new Set(selected.map((n) => n.id).filter((id) => id !== node.id)));
    } else if (selected.length > 1) mark((n) => n.id === node.id);
  };
  useEffect(() => {
    const el = root.current;
    if (!el || off) return;
    const controller = new AbortController();
    const capture = { capture: true, signal: controller.signal };
    type Gesture = { id: number; card: string | undefined; before: ReadonlySet<string>; adds: boolean; from: XYPosition; down: XYPosition; at: XYPosition; on: string | null; drawing: boolean; marked: ReadonlySet<string> };
    let now: Gesture | null = null;
    let frame = 0;
    /** The press belongs to us, React Flow must not hear of it. */
    let mine = false;
    let eatClick = false;
    const inField = (t: EventTarget | null) => t instanceof Element && !!t.closest(".react-flow") && !!t.closest("textarea,input");

    const markIds = (ids: ReadonlySet<string>) => mark((n) => ids.has(n.id));
    const draw = () => {
      const g = now;
      if (!g) return;
      // The agent deleted the open folder under the hand.
      if (surface.current !== g.on) return stop();
      handsOn.current = Date.now();
      const area = el.getBoundingClientRect();
      const x = edgePan(g.at.x, area.left, area.right), y = edgePan(g.at.y, area.top, area.bottom);
      if (x || y) {
        const view = flow.getViewport();
        void flow.setViewport({ ...view, x: view.x + x, y: view.y + y });
      }
      // The start stays on its place of the canvas, also when a wheel moves the view.
      const rect = rectOf(g.from, flow.screenToFlowPosition(g.at));
      g.marked = new Set([...(g.adds ? g.before : []), ...touched(flow.getNodes(), rect)]);
      markIds(g.marked);
      const line = box.current;
      if (line) {
        const corner = flow.flowToScreenPosition(rect), { zoom } = flow.getViewport();
        line.hidden = false;
        line.style.transform = `translate(${corner.x - area.left}px,${corner.y - area.top}px)`;
        line.style.width = `${rect.w * zoom}px`;
        line.style.height = `${rect.h * zoom}px`;
      }
      frame = requestAnimationFrame(draw);
    };
    function stop() {
      cancelAnimationFrame(frame);
      now = null;
      setDrawing(false);
      if (box.current) box.current.hidden = true;
    }
    /** `keep` = false puts back what was marked before. */
    const end = (keep: boolean) => {
      const g = now;
      if (!g) return;
      if (!g.drawing) {
        stop();
        if (!keep || (g.adds && !g.card)) return;
        const ids = new Set(g.adds ? g.before : []);
        if (g.card && !ids.delete(g.card)) ids.add(g.card);
        markIds(ids);
        return focus(ids, g.card);
      }
      // The last move may not have been drawn yet.
      cancelAnimationFrame(frame);
      if (keep) draw();
      stop();
      if (!keep) markIds(g.before);
      focus(keep ? g.marked : g.before);
    };

    // A frame by touch and a lost button have no click: the next press anywhere has its own.
    window.addEventListener("pointerdown", () => { eatClick = false; }, capture);
    el.addEventListener("pointerdown", (e) => {
      if (!e.isPrimary) return;
      mine = false;
      finger.current = e.pointerType === "touch";
      const t = e.target;
      // With Cmd, Ctrl, Alt or Space it is React Flow's click or a pan.
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.altKey || !(modeRef.current || e.shiftKey) || el.dataset.hand) return;
      if (!(t instanceof Element) || !t.closest(".react-flow") || inField(t)) return;
      const card = t.closest<HTMLElement>(".react-flow__node")?.dataset.id;
      const before = new Set(flow.getNodes().filter((n) => n.selected).map((n) => n.id));
      // In the mode a marked card is the handle of the whole group.
      if (!e.shiftKey && card && before.has(card)) return;
      mine = true;
      eatClick = true;
      const at = { x: e.clientX, y: e.clientY };
      now = { id: e.pointerId, card, before, adds: e.shiftKey || finger.current, from: flow.screenToFlowPosition(at), down: at, at, on: surface.current, drawing: false, marked: before };
      el.focus({ preventScroll: true });
      start.current();
    }, capture);
    el.addEventListener("mousedown", (e) => {
      if (!mine) return;
      e.preventDefault();
      e.stopPropagation();
    }, capture);
    el.addEventListener("touchstart", (e) => {
      if (!mine) return;
      if (e.touches.length === 1) return e.stopPropagation();
      // The second finger: a pinch.
      mine = false;
      end(false);
    }, capture);
    window.addEventListener("pointermove", (e) => {
      if (e.pointerId !== now?.id) return;
      // The button came up outside the window.
      if (!e.buttons) return end(true);
      now.at = { x: e.clientX, y: e.clientY };
      if (now.drawing || Math.hypot(now.at.x - now.down.x, now.at.y - now.down.y) < THRESHOLD) return;
      now.drawing = true;
      setDrawing(true);
      draw();
    }, capture);
    window.addEventListener("pointerup", (e) => { if (e.pointerId === now?.id) end(true); }, capture);
    window.addEventListener("pointercancel", (e) => { if (e.pointerId === now?.id) end(false); }, capture);
    window.addEventListener("blur", (e) => { if (e.target === window) end(true); }, capture);
    window.addEventListener("keydown", (e) => {
      if (e.key !== "Escape" || !now) return;
      e.preventDefault();
      e.stopPropagation();
      end(false);
    }, capture);
    window.addEventListener("click", (e) => {
      // A click into the text of a note is only for its caret, React Flow would leave the note marked alone.
      if (inField(e.target) && (modeRef.current || e.shiftKey)) return e.stopPropagation();
      // The keyboard clicks too (detail 0), also after a gesture that ended without a click.
      if (!eatClick || e.detail === 0) return;
      eatClick = false;
      e.preventDefault();
      e.stopPropagation();
    }, capture);
    // Two quick clicks here mark and unmark. They do not open a card or add a note.
    el.addEventListener("dblclick", (e) => {
      if ((modeRef.current || e.shiftKey) && e.target instanceof Element && e.target.closest(".react-flow") && !inField(e.target)) e.stopPropagation();
    }, capture);
    return () => {
      controller.abort();
      stop();
    };
  }, [root, handsOn, surface, off, flow, mark, focus]);
  return { box, selected, many: mode || selected.length > 1, drawing, selecting: mode, setSelecting: setMode, mark, click };
}
