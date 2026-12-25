// Saves where the user leaves the canvas and goes back there (the place itself: lastView.ts).
import { useReactFlow, type Viewport } from "@xyflow/react";
import { type RefObject, useCallback, useLayoutEffect, useRef } from "react";
import type { Artifact, Snapshot } from "../shared/model";
import type { Host } from "./host";
import { placeNow, readLast, saveLast } from "./lastView";
import type { ArtifactNode } from "./nodes";

type Options = {
  threadId: string;
  start: Host["start"];
  root: RefObject<HTMLElement | null>;
  snapshot: RefObject<Snapshot | null>;
  /** The open folder and the view of the canvas under it. */
  folder: RefObject<string | null>;
  canvasView: RefObject<Viewport | null>;
  handsOn: RefObject<number>;
  /** The card in the full view. */
  view: RefObject<{ full: { id: string } | null }>;
  setFolder(id: string | null): void;
  setFull(card: { id: string; from: null }): void;
  /** A whole canvas nobody touched is not a place. */
  untouched(): boolean;
};

/** The answer goes to the place the user left and gives the ids of the cards that were there; null = the canvas opens whole. */
export function useLastView(options: Options) {
  const { threadId } = options;
  const flow = useReactFlow<ArtifactNode>();
  const latest = useRef(options);
  latest.current = options;
  // A layout effect: React Flow forgets the view in its own cleanup, which runs later.
  useLayoutEffect(() => {
    const leave = () => {
      const { root, snapshot, folder, canvasView, view, untouched } = latest.current;
      const cards = snapshot.current?.artifacts.map((a) => a.id) ?? [];
      const { clientWidth: w = 0, clientHeight: h = 0 } = root.current ?? {};
      if (!cards.length || !w || untouched()) return;
      saveLast(threadId, { folder: folder.current, full: view.current.full?.id ?? null, view: flow.getViewport(), canvas: folder.current === null ? null : canvasView.current, size: { w, h }, cards });
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [threadId, flow]);
  return useCallback((artifacts: readonly Artifact[]) => {
    const { start, root, folder, canvasView, handsOn, setFolder, setFull } = latest.current;
    const { clientWidth: w = 0, clientHeight: h = 0 } = root.current ?? {};
    const last = start === "last" ? readLast(threadId) : null;
    const place = last && placeNow(last, artifacts, { w, h });
    if (!place) return null;
    handsOn.current = Date.now();
    folder.current = place.folder;
    setFolder(place.folder);
    canvasView.current = place.canvas;
    if (place.full) setFull({ id: place.full, from: null });
    void flow.setViewport(place.view);
    // Escape leaves the folder, as after opening it by hand.
    if (place.folder && document.activeElement === document.body) root.current?.focus({ preventScroll: true });
    return new Set(last.cards);
  }, [threadId, flow]);
}
