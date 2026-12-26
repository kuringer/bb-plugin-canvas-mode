// Where the lines of the strip lie: 1 line per card, in the order the eye reads the canvas, with a gap before every new row.
import type { Artifact, Box } from "../shared/model";
import { readingRows } from "./tidy";

/** `at` = 0 to 1 along the strip. */
export type Tick = { card: Artifact; at: number };

/** px between two lines when there is room for it. */
export const PITCH = 13;
const ROW_GAP = 0.6;

/** `width` = px the strip would like; with less the lines only move closer. */
export function ticksOf(cards: readonly Artifact[]): { ticks: Tick[]; width: number } {
  let steps = 0.5;
  const placed = readingRows(cards).flatMap((row, r) => row.map((card, i) => {
    if (r > 0 && i === 0) steps += ROW_GAP;
    return { card, at: steps++ };
  }));
  const length = steps - 0.5;
  return { ticks: placed.map((t) => ({ ...t, at: t.at / length })), width: Math.round(length * PITCH) };
}

/** The line next to the pointer. */
export const nearestTick = (ticks: readonly Tick[], at: number) =>
  ticks.reduce((best, t, i) => (Math.abs(t.at - at) < Math.abs((ticks[best]?.at ?? Infinity) - at) ? i : best), 0);

/** How much of the card is in the view, and how much of the view it takes: 0 to 1. */
function shareOf(card: Box, view: Box): { card: number; view: number } {
  const w = Math.min(card.x + card.w, view.x + view.w) - Math.max(card.x, view.x);
  const h = Math.min(card.y + card.h, view.y + view.h) - Math.max(card.y, view.y);
  const both = w > 0 && h > 0 ? w * h : 0;
  return { card: both / (card.w * card.h), view: both / (view.w * view.h) };
}
/** At least half of the card, or the card fills half of the view. */
export const inView = (card: Box, view: Box) => {
  const share = shareOf(card, view);
  return share.card >= 0.5 || share.view >= 0.5;
};

/** The user is no longer at the card they went to. The top of a tall one is still there. */
export const isLeft = (card: Box, view: Box) => !inView(card, view) && shareOf(card, view).view < 0.15;

/** Where an arrow of the strip goes. Without a card the user went to: on from the only one in view, else to the one in the middle of the view. */
export function stepFrom(ticks: readonly Tick[], current: string | null, by: 1 | -1, view: Box): Artifact | undefined {
  const next = (i: number) => ticks[(i + by + ticks.length) % ticks.length]?.card;
  const at = ticks.findIndex((t) => t.card.id === current);
  if (at >= 0) return next(at);
  const seen = ticks.filter((t) => inView(t.card, view));
  const [only] = seen;
  if (seen.length === 1 && only) return next(ticks.indexOf(only));
  if (!only || seen.length === ticks.length) return (by > 0 ? ticks[0] : ticks.at(-1))?.card;
  const far = ({ card }: Tick) => Math.hypot(card.x + card.w / 2 - view.x - view.w / 2, card.y + card.h / 2 - view.y - view.h / 2);
  return seen.reduce((best, t) => (far(t) < far(best) ? t : best), only).card;
}
