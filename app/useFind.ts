// The search of the canvas as its parts see it: open, stay at what was found, or go back where the user was.
import { useReactFlow, type Viewport } from "@xyflow/react";
import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import type { Snapshot } from "../shared/model";
import { type Painter, painter } from "./findPaint";
import type { ArtifactNode } from "./nodes";
import type { Known } from "./useFindIndex";
import type { useVersions } from "./useVersions";

type Versions = Pick<ReturnType<typeof useVersions>, "at" | "restore">;
type Home = { folder: string | null; view: Viewport; canvas: Viewport | null; full: string | null; version: Versions["at"]; /** The message. */ field: HTMLElement | null; /** The note the user was writing. */ editing: string | null };
type Options = {
  root: RefObject<HTMLElement | null>;
  snapshot: RefObject<Snapshot | null>;
  folder: RefObject<string | null>;
  canvasView: RefObject<Viewport | null>;
  view: RefObject<{ full: { id: string } | null; editing: string | null }>;
  versions: Versions;
  setEditing(id: string): void;
  setFull(card: { id: string; from: null } | null): void;
  /** Shows a surface at exactly this view. */
  goTo(folder: string | null, view: Viewport): void;
  /** Ends what the user does with the canvas: a note they write, a mode, a flight. */
  leave(): void;
};

const GLOW_MS = 1400;
/** After this long Escape would take the user away from their work. */
const AWAY_MS = 180_000;

export type Finder = ReturnType<typeof useFind>;
export function useFind({ root, snapshot, folder, canvasView, view, versions, setFull, setEditing, goTo, leave }: Options) {
  const flow = useReactFlow<ArtifactNode>();
  const [open, setOpen] = useState(false);
  /** The user stayed at what they found and may still go back. */
  const [away, setAway] = useState(false);
  const home = useRef<Home | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const query = useRef("");
  const glow = useRef(0);
  const known = useRef<Known>(new Map());
  const paint = useRef<Painter | null>(null);
  const version = useRef(versions.at);
  version.current = versions.at;
  const { restore } = versions;
  const isOpen = useRef(open);
  isOpen.current = open;
  const getPainter = useCallback(() => {
    if (!root.current) throw new Error("The canvas is gone");
    paint.current ??= painter(root.current);
    return paint.current;
  }, [root]);

  const start = useCallback(() => {
    if (isOpen.current) {
      field.current?.focus();
      field.current?.select();
      return;
    }
    const focused = document.activeElement;
    const full = view.current.full?.id ?? null;
    home.current = {
      folder: folder.current, view: flow.getViewport(), canvas: canvasView.current, full, version: version.current, editing: view.current.editing,
      field: focused instanceof HTMLElement && focused.closest(".p-dock") ? focused : null,
    };
    window.clearTimeout(glow.current);
    getPainter().clear();
    getPainter().forget();
    // Pages change by themselves.
    for (const k of known.current.values()) Object.assign(k, { live: false, silent: 0 });
    leave();
    if (full) setFull(null);
    setAway(false);
    setOpen(true);
  }, [flow, view, folder, canvasView, setFull, leave, getPainter]);

  /** `goal` = where the view is on its way to. */
  const stay = useCallback((goal?: Viewport) => {
    const was = home.current, now = goal ?? flow.getViewport();
    setOpen(false);
    // The words shine a moment longer: the user sees where they have landed.
    glow.current = window.setTimeout(() => getPainter().clear(), GLOW_MS);
    setAway(!!was && (was.folder !== folder.current || was.full !== null || was.editing !== null || getPainter().strayed() || Math.hypot(was.view.x - now.x, was.view.y - now.y) > 2 || was.view.zoom !== now.zoom));
    root.current?.focus({ preventScroll: true });
  }, [flow, root, folder, getPainter]);
  const back = useCallback(() => {
    const was = home.current;
    home.current = null;
    window.clearTimeout(glow.current);
    setOpen(false);
    setAway(false);
    getPainter().clear();
    getPainter().back();
    root.current?.focus({ preventScroll: true });
    if (!was) return;
    const there = (id: string | null) => id === null || !!snapshot.current?.artifacts.some((a) => a.id === id);
    if (there(was.folder)) {
      goTo(was.folder, was.view);
      canvasView.current = was.canvas;
      if (was.full && there(was.full)) {
        setFull({ id: was.full, from: null });
        restore(was.full, was.version);
      }
      if (was.editing && there(was.editing)) setEditing(was.editing);
    }
    if (was.field?.isConnected) was.field.focus({ preventScroll: true });
  }, [root, snapshot, canvasView, setFull, setEditing, restore, goTo, getPainter]);
  const forget = useCallback(() => setAway(false), []);
  useEffect(() => {
    if (!away) return;
    const timer = window.setTimeout(forget, AWAY_MS);
    return () => window.clearTimeout(timer);
  }, [away, forget]);
  // The paint belongs to the document, not to the canvas.
  useEffect(() => () => {
    window.clearTimeout(glow.current);
    paint.current?.clear();
  }, []);
  /** The surface the search began on. */
  const from = open ? home.current?.folder ?? null : null;
  return { open, away, from, start, stay, back, forget, field, query, known: known.current, getPainter };
}
