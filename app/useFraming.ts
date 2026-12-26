// What the view shows: the free part of the canvas ends above the dock.
import { useReactFlow } from "@xyflow/react";
import { type RefObject, useCallback, useEffect, useRef } from "react";
import type { Box } from "../shared/model";
import { motion } from "./motion";
import type { ArtifactNode } from "./nodes";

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
  const frame = useCallback((ids?: string[], duration = 300, ease?: (t: number) => number) => {
    framed.current = ids;
    // Reserve two chip rows before the first pick. Once visible, they are part of the measured dock.
    const bottom = (dock.current?.offsetHeight ?? 160) + (dock.current?.querySelector(".p-chips") ? 28 : 100);
    void flow.fitView({ ...(ids ? { nodes: ids.map((id) => ({ id })) } : {}), padding: { top: "64px", left: "32px", right: "32px", bottom: `${bottom}px` }, maxZoom: 1, minZoom: 0.15, duration: motion(duration), ...(ease && { ease }) });
  }, [dock, flow]);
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
  return { frame, visible, middle, untouched };
}
