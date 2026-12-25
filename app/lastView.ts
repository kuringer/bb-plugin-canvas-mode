// Where the user left each canvas. It stays in this browser: the same place would be another one in a window of another size.
import type { Viewport } from "@xyflow/react";
import type { Artifact } from "../shared/model";

type Size = { w: number; h: number };
/** `canvas` = the view of the canvas under an open folder, `full` = the card in the full view, `cards` = what was there. */
export type LastView = { folder: string | null; full: string | null; view: Viewport; canvas: Viewport | null; cards: string[] };

const KEY = "canvas-mode.places";
/** Threads that keep their place, the latest ones. */
const KEPT = 200;

function all(): [string, LastView][] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(saved) ? saved : [];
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

/**
 * The saved place on the canvas of today; null when no card would be seen in a window of this size. The view is not adapted
 * to another size: bb's bottom bar loads after the canvas, so every reload would move it a little.
 */
export function placeNow(last: LastView, artifacts: readonly Artifact[], size: Size) {
  const open = last.folder === null || artifacts.some((a) => a.id === last.folder && a.kind === "folder");
  const folder = open ? last.folder : null;
  const view = open ? last.view : last.canvas;
  if (!view) return null;
  const seen = artifacts.some((a) => {
    const x = a.x * view.zoom + view.x, y = a.y * view.zoom + view.y;
    return a.parent === folder && x < size.w && y < size.h && x + a.w * view.zoom > 0 && y + a.h * view.zoom > 0;
  });
  if (!seen) return null;
  const full = artifacts.find((a) => a.id === last.full && a.parent === folder)?.id ?? null;
  return { folder, full, view, canvas: last.canvas };
}
