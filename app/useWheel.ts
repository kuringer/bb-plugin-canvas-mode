// Wheel events target whatever has just moved under the pointer. Decide once per gesture,
// above React Flow and the dock, so neither a new target nor the end of a scroll steals it.
import { useReactFlow, type Viewport } from "@xyflow/react";
import { type RefObject, useEffect, useRef } from "react";
import type { Picture } from "./usePicture";

const PAUSE = 150;
export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 3;
// Keep React Flow's mouse drag and touchscreen pinch, not its keyboard and wheel bindings.
export const inputProps = {
  panActivationKeyCode: null,
  zoomActivationKeyCode: null,
  zoomOnScroll: false,
  zoomOnDoubleClick: false,
  minZoom: MIN_ZOOM,
  maxZoom: MAX_ZOOM,
};
export type Delta = { x: number; y: number };
type Wheel = Pick<WheelEvent, "deltaMode" | "deltaX" | "deltaY" | "shiftKey" | "ctrlKey">;
type Scroll = Pick<Element, "scrollTop" | "scrollLeft" | "scrollHeight" | "scrollWidth" | "clientHeight" | "clientWidth">;

/** `cmd` = Cmd was down when the gesture began. A pinch always has `ctrlKey`. */
export function wheelDelta(e: Wheel, area: { width: number; height: number }, cmd = false): Delta | { scale: number } {
  // Read deltaMode first: Firefox can change the units when it is accessed.
  const mode = e.deltaMode;
  const x = e.deltaX * (mode === 2 ? area.width : mode === 1 ? 16 : 1);
  const y = e.deltaY * (mode === 2 ? area.height : mode === 1 ? 16 : 1);
  if (e.ctrlKey || cmd) {
    // Keep fine pinch deltas continuous, but bound even a page-sized wheel notch.
    return { scale: 2 ** Math.max(-0.25, Math.min(0.25, -y * 0.02)) };
  }
  return e.shiftKey && !x ? { x: mode === 2 ? e.deltaY * area.width : y, y: 0 } : { x, y };
}

/** Only a fresh pan needs a hit test. Pinches always take the canvas. */
export function wheelOwner(delta: Delta | { scale: number }, elapsed: number, dragging: boolean) {
  if ("scale" in delta || dragging) return "canvas";
  if (!delta.x && !delta.y) return "ignore";
  return elapsed >= PAUSE ? "pick" : "keep";
}

export function scrollCard(el: Scroll, delta: Delta, onlySelected: boolean) {
  if (!onlySelected) return false;
  const horizontal = Math.abs(delta.x) > Math.abs(delta.y);
  const pos = horizontal ? el.scrollLeft : el.scrollTop;
  const end = horizontal ? el.scrollWidth - el.clientWidth : el.scrollHeight - el.clientHeight;
  const by = horizontal ? delta.x : delta.y;
  return by < 0 ? pos > 0 : by > 0 && pos < end;
}

export function zoomAt(view: Viewport, at: Delta, factor: number, min = MIN_ZOOM, max = MAX_ZOOM): Viewport {
  const zoom = Math.max(min, Math.min(max, view.zoom * factor));
  const ratio = zoom / view.zoom;
  return { x: at.x + (view.x - at.x) * ratio, y: at.y + (view.y - at.y) * ratio, zoom };
}

function localScroll(root: HTMLElement, target: Element, delta: Delta) {
  const edit = target.closest(".p-note-edit");
  if (edit) return edit;
  const node = target.closest(".react-flow__node");
  if (node) {
    const el = target.closest(".p-scroll");
    const only = node.classList.contains("selected") && root.querySelectorAll(".react-flow__node.selected").length === 1;
    return el && scrollCard(el, delta, only) ? el : null;
  }
  // bb owns the message list and composer. Keep native scrolling, also at their ends.
  for (let el: Element | null = target; el && el !== root; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY)) return el;
    if (el.scrollWidth > el.clientWidth && /auto|scroll/.test(getComputedStyle(el).overflowX)) return el;
  }
  return target.closest(".p-menu,.p-trash,.p-comment-pop,.p-find");
}

type Options = {
  root: RefObject<HTMLElement | null>;
  handsOn: RefObject<number>;
  /** The surface on screen. It changes at once, before React draws it. */
  surface: RefObject<string | null>;
  full: boolean;
  /** In the full view: a picture takes the gestures over it. */
  picture: RefObject<Picture | null>;
  dragging: boolean;
};

export function useWheel({ root, handsOn, surface, full, picture, dragging }: Options) {
  const flow = useReactFlow();
  // A drag can end in the middle of a wheel gesture or a cumulative pinch.
  const inDrag = useRef(dragging);
  inDrag.current = dragging;
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const controller = new AbortController();
    const capture = { capture: true, passive: false, signal: controller.signal };
    let last = -Infinity, timer = 0, frame = 0;
    let owner: Element | null = null;
    let cmd = false;
    let pinched = -Infinity;
    let pending: { view: Viewport; on: string | null } | undefined;
    // A move that waits for its frame belongs to its surface: opening another one has already set a new view.
    const queued = () => (pending?.on === surface.current ? pending.view : undefined);
    const now = () => queued() ?? flow.getViewport();
    function move(view: Viewport) {
      pending = { view, on: surface.current };
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0;
        const next = queued();
        pending = undefined;
        if (next) void flow.setViewport(next);
      });
    }
    const overPicture = (e: Event) => (full && e.target instanceof Element && e.target.closest(".p-full-area") ? picture.current : null);
    function pinch(e: MouseEvent, scale: number, rect: DOMRect) {
      if (!el || !Number.isFinite(scale) || scale <= 0) return;
      if (full) return overPicture(e)?.move({ x: e.clientX, y: e.clientY }, { scale });
      // Cache the raster only while scaling. Redraw at the final resolution once the fingers lift.
      if (!timer) el.dataset.zooming = "";
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { timer = 0; delete el.dataset.zooming; }, PAUSE);
      move(zoomAt(now(), { x: e.clientX - rect.left, y: e.clientY - rect.top }, scale));
    }
    el.addEventListener("wheel", (e) => {
      handsOn.current = Date.now();
      const inPicture = overPicture(e);
      if (full && !inPicture) {
        if (e.ctrlKey || e.metaKey) e.preventDefault();
        return;
      }
      // WebKit may report the same pinch in both formats.
      if (e.ctrlKey && e.timeStamp - pinched < PAUSE) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      // Cmd pressed in the middle of a pan or in its momentum does not turn it into a zoom.
      cmd = e.metaKey && (cmd || e.timeStamp - last >= PAUSE);
      const area = el.getBoundingClientRect();
      const delta = wheelDelta(e, area, cmd);
      if (inPicture) {
        last = e.timeStamp;
        e.preventDefault();
        inPicture.move({ x: e.clientX, y: e.clientY }, delta);
        return;
      }
      const route = wheelOwner(delta, e.timeStamp - last, inDrag.current);
      if (route === "ignore") return;
      last = e.timeStamp;
      if (route === "canvas") owner = null;
      if (route === "pick" && !("scale" in delta) && e.target instanceof Element) {
        // In Hand the pane lies over the cards.
        const below = el.dataset.hand ? document.elementsFromPoint(e.clientX, e.clientY).find((n) => n.closest(".react-flow__node")) : undefined;
        owner = localScroll(el, e.target.matches(".react-flow__pane") && below ? below : e.target, delta);
      }
      if (owner) {
        if (e.target instanceof Element && owner.contains(e.target)) {
          if (owner.closest(".react-flow")) e.stopPropagation();
        } else {
          // Momentum left the original scroller: never scroll its new neighbour.
          e.preventDefault();
          e.stopPropagation();
          if (owner.isConnected && !("scale" in delta)) owner.scrollBy(delta.x, delta.y);
        }
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if ("scale" in delta) pinch(e, delta.scale, area);
      else {
        const v = now();
        move({ x: v.x - delta.x, y: v.y - delta.y, zoom: v.zoom });
      }
    }, capture);
    // Whatever follows a switch of the window is a new gesture.
    window.addEventListener("blur", (e) => {
      if (e.target === window) { last = -Infinity; owner = null; }
    }, { signal: controller.signal });

    // Safari trackpads report a cumulative scale. React Flow already handles touchscreen pinches.
    let touches = 0, scale = 1;
    for (const name of ["touchstart", "touchend", "touchcancel"] as const) {
      el.addEventListener(name, (e) => { touches = e.touches.length; }, { ...capture, passive: true });
    }
    for (const name of ["gesturestart", "gesturechange", "gestureend"]) {
      el.addEventListener(name, (event) => {
        event.preventDefault();
        if (touches) return;
        handsOn.current = Date.now();
        pinched = event.timeStamp;
        const e = event as MouseEvent & { scale: number };
        if (name === "gesturechange") pinch(e, e.scale / scale, el.getBoundingClientRect());
        scale = name === "gestureend" ? 1 : e.scale;
      }, capture);
    }
    return () => {
      controller.abort();
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
      delete el.dataset.zooming;
    };
  }, [root, handsOn, surface, full, picture, flow]);
}
