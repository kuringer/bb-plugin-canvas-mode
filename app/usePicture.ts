// A picture in the full view comes closer and moves like the canvas. `useWheel` reads the gestures, a drag moves it too.
import type { Viewport } from "@xyflow/react";
import { type PointerEvent, type RefObject, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { geometry } from "./anchors";
import { type Delta, MAX_ZOOM, zoomAt } from "./useWheel";

/** Takes a gesture over the picture. */
export type Picture = { move(at: Delta, by: Delta | { scale: number }): void };
/** x and y in parts of the place, so a resize and 2 pictures side by side need nothing more. */
const WHOLE: Viewport = { x: 0, y: 0, zoom: 1 };
const between = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));

/** `id` = null for a card that is not a picture. The view is only for this card: the next one opens whole. */
export function usePicture(id: string | null, area: RefObject<HTMLElement | null>, handle: RefObject<Picture | null>) {
  const [state, setState] = useState({ id, view: WHOLE });
  if (state.id !== id) setState({ id, view: WHOLE });
  const view = state.id === id ? state.view : WHOLE;
  // More events than 1 may come before React draws.
  const latest = useRef(view);
  useLayoutEffect(() => {
    latest.current = view;
    // For the pins and the mark under the pointer it is the same as a scroll.
    area.current?.querySelectorAll(".p-picture").forEach((el) => { el.dispatchEvent(new Event("scroll")); });
  }, [view, area]);
  const show = (next: Viewport) => {
    latest.current = next;
    setState({ id, view: next });
  };
  const move: Picture["move"] = (at, by) => {
    const places = Array.from(area.current?.querySelectorAll<HTMLElement>(".p-picture") ?? []);
    const over = (el: HTMLElement) => { const r = el.parentElement?.getBoundingClientRect(); return !!r && at.x >= r.left && at.x <= r.right && at.y >= r.top && at.y <= r.bottom; };
    const el = places.find(over) ?? places[0];
    const place = el?.parentElement?.getBoundingClientRect();
    if (!el || !place) return;
    const { area: fit } = geometry(el);
    const { width, height } = place;
    let v = { x: latest.current.x * width, y: latest.current.y * height, zoom: latest.current.zoom };
    if ("scale" in by) {
      const pixels = el.querySelector("img")?.naturalWidth ?? 0;
      // Beside the picture the nearest edge is meant.
      const x = between(at.x - place.left, v.x + fit.x * v.zoom, v.x + (fit.x + fit.w) * v.zoom);
      const y = between(at.y - place.top, v.y + fit.y * v.zoom, v.y + (fit.y + fit.h) * v.zoom);
      v = zoomAt(v, { x, y }, by.scale, 1, MAX_ZOOM * Math.max(1, pixels / fit.w));
    } else v = { ...v, x: v.x - by.x, y: v.y - by.y };
    // It always covers the place it has when whole, so it cannot get lost.
    const far = 1 - v.zoom;
    show({ x: between(v.x, (fit.x + fit.w) * far, fit.x * far) / width, y: between(v.y, (fit.y + fit.h) * far, fit.y * far) / height, zoom: v.zoom });
  };
  useImperativeHandle<Picture | null, Picture | null>(handle, () => (id === null ? null : { move }));
  const hand = useRef<Delta | null>(null);
  const close = view.zoom > 1;
  return {
    view,
    close,
    whole: () => show(WHOLE),
    drag: {
      onPointerDown(e: PointerEvent<HTMLElement>) {
        const canvas = e.currentTarget.closest<HTMLElement>(".p-canvas");
        if (!close || e.button || canvas?.dataset.commenting !== undefined || !(e.target instanceof Element) || !e.target.closest(".p-picture")) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        hand.current = { x: e.clientX, y: e.clientY };
      },
      onPointerMove(e: PointerEvent) {
        const from = hand.current;
        if (!from) return;
        hand.current = { x: e.clientX, y: e.clientY };
        move(hand.current, { x: from.x - e.clientX, y: from.y - e.clientY });
      },
      onLostPointerCapture() { hand.current = null; },
    },
  };
}
