// Saves where the user leaves the canvas and goes back there (the place itself: lastView.ts).
import { useReactFlow, type Viewport } from "@xyflow/react";
import { type RefObject, useCallback, useLayoutEffect, useRef } from "react";
import type { Artifact, Snapshot } from "../shared/model";
import type { Host } from "./host";
import { type LastView, type Place, placeNow, readLast, samePlace, saveLast } from "./lastView";
import { afterPaint } from "./motion";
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
  frame(ids?: string[], duration?: number): void;
};

/** The restored place when nobody moved anything: what was deleted meanwhile closes by itself, a folder to the canvas under it. */
function unmoved(place: Place, cards: readonly string[], framed: Viewport | null): Place {
  const gone = (id: string | null) => id !== null && !cards.includes(id);
  if (gone(place.folder)) return { folder: null, full: null, view: place.canvas, canvas: null };
  return { ...place, full: gone(place.full) ? null : place.full, view: place.view ?? framed };
}

/** The answer goes to the place the user left and gives the ids of the cards that were there; null = the canvas opens whole. */
export function useLastView(options: Options) {
  const { threadId } = options;
  const flow = useReactFlow<ArtifactNode>();
  const latest = useRef(options);
  latest.current = options;
  const restored = useRef<{ from: LastView; place: Place } | null>(null);
  // A layout effect: React Flow forgets the view in its own cleanup, which runs later.
  useLayoutEffect(() => {
    const leave = () => {
      const { root, snapshot, folder, canvasView, view, untouched } = latest.current;
      const cards = snapshot.current?.artifacts.map((a) => a.id) ?? [];
      if (!cards.length || !root.current?.clientWidth || (folder.current === null && untouched())) return;
      const place = { folder: folder.current, full: view.current.full?.id ?? null, view: flow.getViewport(), canvas: folder.current === null ? null : canvasView.current };
      // Nobody moved anything here: a place saved meanwhile in another window is newer.
      const was = restored.current;
      const still = was && samePlace(place, unmoved(was.place, cards, untouched() ? place.view : null));
      if (still && JSON.stringify(readLast(threadId)) !== JSON.stringify(was.from)) return;
      saveLast(threadId, { ...place, cards });
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [threadId, flow]);
  return useCallback((artifacts: readonly Artifact[]) => {
    const { start, root, folder, canvasView, handsOn, setFolder, setFull, frame } = latest.current;
    const { clientWidth: w = 0, clientHeight: h = 0 } = root.current ?? {};
    const last = start === "last" ? readLast(threadId) : null;
    const place = last && placeNow(last, artifacts, { w, h });
    if (!last || !place) return null;
    restored.current = { from: last, place };
    handsOn.current = place.view ? Date.now() : 0;
    folder.current = place.folder;
    setFolder(place.folder);
    canvasView.current = place.canvas;
    if (place.full) setFull({ id: place.full, from: null });
    if (place.view) void flow.setViewport(place.view);
    else afterPaint(() => frame(undefined, 0));
    // Escape leaves the folder, as after opening it by hand.
    if (place.folder && document.activeElement === document.body) root.current?.focus({ preventScroll: true });
    return new Set(last.cards);
  }, [threadId, flow]);
}
