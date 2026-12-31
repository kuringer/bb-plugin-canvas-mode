// Where the view goes for the words found: as little as possible, but so that they can be read with their card around them.
import type { Viewport } from "@xyflow/react";
import { type Box, clamp } from "../shared/model";

/** Px of the canvas. `size` = of the letters. No boxes = only the card is known. */
export type Place = { boxes: Box[]; size: number };
/** The free part of the canvas, px of the screen from its corner. */
export type Area = { left: number; top: number; right: number; bottom: number };

/** Smaller letters on the screen are not readable, then they get `NICE`. */
const READABLE = 10.5;
const NICE = 14;
const EDGE = 24;

/** The smallest box with all of these in it. */
export const around = (boxes: readonly Box[]): Box | null => {
  const [first] = boxes;
  if (!first) return null;
  const x = Math.min(...boxes.map((b) => b.x)), y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
};

/** null = the words are already in front of the user. */
export function aim(view: Viewport, area: Area, card: Box, place: Place): Viewport | null {
  const width = area.right - area.left, height = area.bottom - area.top;
  const words = around(place.boxes);
  const size = place.size || NICE;
  const readable = size * view.zoom >= READABLE;
  const zoom = words ? (readable ? view.zoom : clamp(NICE / size, 0.25, 1.25)) : clamp(Math.min(width / card.w, height / card.h) * 0.9, Math.min(view.zoom, 0.6), 1);
  const target = words ?? card;
  const x = view.x + target.x * view.zoom, y = view.y + target.y * view.zoom;
  // In the middle of the free part nothing has to move.
  const [padX, padY] = words ? [width * 0.06, height * 0.12] : [0, 0];
  if (zoom === view.zoom && x >= area.left + padX && x + target.w * zoom <= area.right - padX && y >= area.top + padY && y + target.h * zoom <= area.bottom - padY) return null;
  // Along each axis: the whole card in the middle when it fits, else the words, else the start of the words.
  const along = (from: number, room: number, cardAt: number, cardLength: number, at: number, length: number, share: number) => {
    if (cardLength * zoom <= room - 2 * EDGE) return from + (room - cardLength * zoom) / 2 - cardAt * zoom;
    const lead = Math.max(EDGE, (room - length * zoom) * share);
    // No empty ground before the start or after the end of the card.
    return clamp(from + lead - at * zoom, from + room - EDGE - (cardAt + cardLength) * zoom, from + EDGE - cardAt * zoom);
  };
  return {
    zoom,
    x: along(area.left, width, card.x, card.w, target.x, target.w, 0.5),
    y: along(area.top, height, card.y, card.h, target.y, target.h, 0.4),
  };
}
