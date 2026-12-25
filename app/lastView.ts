// Where the user left each canvas. It stays in this browser: the same place would be another one in a window of another size.
import type { Viewport } from "@xyflow/react";
import type { Artifact } from "../shared/model";

type Size = { w: number; h: number };
/** `canvas` = the view of the canvas under an open folder, `full` = the card in the full view, `cards` = what was there. */
export type LastView = { folder: string | null; full: string | null; view: Viewport; canvas: Viewport | null; cards: string[] };

const KEY = "canvas-mode.places";
/** Threads that keep their place, the latest ones. */
const KEPT = 200;

const orNull = (v: unknown, is: (v: unknown) => boolean) => v === null || is(v);
const isText = (v: unknown) => typeof v === "string";
function isView(v: unknown) {
  const { x, y, zoom } = (v ?? {}) as Partial<Viewport>;
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(zoom) && Number(zoom) > 0;
}
/** Another version or a broken write must not stop the canvas or the next saves. */
function isEntry(entry: unknown): entry is [string, LastView] {
  if (!Array.isArray(entry) || !isText(entry[0])) return false;
  const { folder, full, view, canvas, cards } = (entry[1] ?? {}) as Partial<Record<keyof LastView, unknown>>;
  return orNull(folder, isText) && orNull(full, isText) && isView(view) && orNull(canvas, isView) && Array.isArray(cards) && cards.every(isText);
}
function all(): [string, LastView][] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(saved) ? saved.filter(isEntry) : [];
  } catch {
    return [];
  }
}
export const readLast = (threadId: string) => all().find(([id]) => id === threadId)?.[1] ?? null;
export function saveLast(threadId: string, last: LastView) {
  try {
    localStorage.setItem(KEY, JSON.stringify([[threadId, last], ...all().filter(([id]) => id !== threadId)].slice(0, KEPT)));
  } catch {
    // No room or no storage: the canvas opens whole.
  }
}

/** `view` null = the cards there are framed. */
export type Place = Omit<LastView, "cards" | "view"> & { view: Viewport | null };
export const samePlace = (a: Place, b: Place) =>
  a.folder === b.folder && a.full === b.full && a.view?.x === b.view?.x && a.view?.y === b.view?.y && a.view?.zoom === b.view?.zoom;

/**
 * The saved place on the canvas of today; null when nothing is open there and no card would be seen in a window of this size.
 * The view is not adapted to another size: bb's bottom bar loads after the canvas, so every reload would move it a little.
 */
export function placeNow(last: LastView, artifacts: readonly Artifact[], size: Size): Place | null {
  const open = last.folder === null || artifacts.some((a) => a.id === last.folder && a.kind === "folder");
  const folder = open ? last.folder : null;
  const view = open ? last.view : last.canvas;
  const cards = artifacts.filter((a) => a.parent === folder);
  const full = cards.find((a) => a.id === last.full)?.id ?? null;
  const seen = !!view && cards.some((a) => {
    const x = a.x * view.zoom + view.x, y = a.y * view.zoom + view.y;
    return x < size.w && y < size.h && x + a.w * view.zoom > 0 && y + a.h * view.zoom > 0;
  });
  if (!seen && folder === null && full === null) return null;
  return { folder, full, view: seen || !cards.length ? view : null, canvas: last.canvas };
}
