// What the view shows: the free part of the canvas ends above the dock.
import { useReactFlow } from "@xyflow/react";
import { type RefObject, useCallback, useEffect, useRef } from "react";
import type { Box } from "../shared/model";
import { motion } from "./motion";
import type { ArtifactNode } from "./nodes";

/** A card that would be smaller as a whole shows its top instead, readable. */
const SMALL = 0.25;
const READABLE = 0.5;
const TOP = 64;
const SIDE = 32;

type Ease = (t: number) => number;
type Options = {
  root: RefObject<HTMLElement | null>;
  dock: RefObject<HTMLElement | null>;
  handsOn: RefObject<number>;
  /** There are cards on the screen that the view can adapt to. */
  adapts(): boolean;
};

export function useFraming({ root, dock, handsOn, adapts }: Options) {
  const flow = useReactFlow<ArtifactNode>();
  /** What the view was framed on last: a change of the size keeps it there. */
  const framed = useRef<string[] | undefined>(undefined);
  // Reserve two chip rows before the first pick. Once visible, they are part of the measured dock.
  const under = useCallback(() => (dock.current?.offsetHeight ?? 160) + (dock.current?.querySelector(".p-chips") ? 28 : 100), [dock]);
  const frame = useCallback((ids?: string[], duration = 300, ease?: Ease) => {
    framed.current = ids;
    void flow.fitView({ ...(ids ? { nodes: ids.map((id) => ({ id })) } : {}), padding: { top: `${TOP}px`, left: `${SIDE}px`, right: `${SIDE}px`, bottom: `${under()}px` }, maxZoom: 1, minZoom: 0.15, duration: motion(duration), ...(ease && { ease }) });
  }, [flow, under]);
  /** 1 card: whole, or the top of a tall one. */
  const frameCard = useCallback((card: Box & { id: string }, duration: number, ease: Ease) => {
    const { clientWidth = 0, clientHeight = 0 } = root.current ?? {};
    const wide = (clientWidth - 2 * SIDE) / card.w;
    const whole = (clientHeight - TOP - under()) / card.h;
    if (whole >= SMALL || wide <= whole) return frame([card.id], duration, ease);
    const zoom = Math.min(READABLE, wide);
    void flow.setViewport({ x: clientWidth / 2 - (card.x + card.w / 2) * zoom, y: TOP - card.y * zoom, zoom }, { duration: motion(duration), ease });
  }, [root, flow, frame, under]);
  // bb's composer and messages load after the canvas and make the dock taller, bb's bottom bar makes the canvas lower: until the user touches the view, it adapts.
  useEffect(() => {
    if (!dock.current || !root.current) return;
    const size = new ResizeObserver(() => {
      root.current?.style.setProperty("--p-dock-h", `${dock.current?.offsetHeight ?? 0}px`);
      if (handsOn.current === 0 && adapts()) frame(framed.current);
    });
    size.observe(dock.current);
    size.observe(root.current);
    return () => size.disconnect();
  }, [root, dock, handsOn, adapts, frame]);
  const visible = useCallback((a: Box) => {
    const area = root.current?.getBoundingClientRect();
    if (!area) return true;
    const from = flow.flowToScreenPosition({ x: a.x, y: a.y });
    const to = flow.flowToScreenPosition({ x: a.x + a.w, y: a.y + a.h });
    return from.x >= area.left && from.y >= area.top && to.x <= area.right && to.y <= area.bottom - (dock.current?.offsetHeight ?? 0);
  }, [root, dock, flow]);
  const middle = () => {
    const r = root.current?.getBoundingClientRect();
    return flow.screenToFlowPosition({ x: (r?.left ?? 0) + (r?.width ?? 0) / 2, y: (r?.top ?? 0) + ((r?.height ?? 0) - (dock.current?.offsetHeight ?? 0)) / 2 });
  };
  /** The view shows all cards of the canvas and the user has not touched it. */
  const untouched = useCallback(() => handsOn.current === 0 && framed.current === undefined, [handsOn]);
  return { frame, frameCard, visible, middle, untouched };
}
