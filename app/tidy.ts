// Order of the cards on a surface: how the eye reads them, and "Tidy up" into rows without overlaps.
import { type Artifact, type Box, GAP, nearestTo } from "../shared/model";

/** Rows from the top, each from the left. A card belongs to the row whose first card it starts next to. */
export function readingRows<T extends Box>(cards: readonly T[]): T[][] {
  const rows: T[][] = [];
  for (const c of [...cards].sort((a, b) => a.y - b.y)) {
    const row = rows.at(-1);
    const first = row?.[0];
    if (row && first && c.y < first.y + first.h / 2) row.push(c);
    else rows.push([c]);
  }
  return rows.map((r) => r.sort((a, b) => a.x - b.x));
}
export const readingOrder = <T extends Box>(cards: readonly T[]): T[] => readingRows(cards).flat();

/** New places in rows, from the corner where the cards are now. A note that lies on a card goes with it. */
export function tidy(cards: readonly Artifact[]): { id: string; x: number; y: number }[] {
  const mates = new Map<string, Artifact[]>();
  const heads: Artifact[] = [];
  for (const c of cards) {
    const on = c.kind === "note" ? nearestTo(c, cards) : null;
    if (on) mates.set(on.id, [...(mates.get(on.id) ?? []), c]);
    else heads.push(c);
  }
  const blocks = readingOrder(heads.map((head) => {
    const all = [head, ...(mates.get(head.id) ?? [])];
    const x = Math.min(...all.map((c) => c.x)), y = Math.min(...all.map((c) => c.y));
    return { all, x, y, w: Math.max(...all.map((c) => c.x + c.w)) - x, h: Math.max(...all.map((c) => c.y + c.h)) - y };
  }));
  const left = Math.min(...blocks.map((b) => b.x));
  const width = Math.max(...blocks.map((b) => b.w), Math.sqrt(blocks.reduce((sum, b) => sum + (b.w + GAP) * (b.h + GAP), 0) * 1.8));
  let x = left, y = Math.min(...blocks.map((b) => b.y)), rowH = 0;
  return blocks.flatMap((b) => {
    if (x > left && x + b.w > left + width) {
      x = left;
      y += rowH + GAP;
      rowH = 0;
    }
    const dx = x - b.x, dy = y - b.y;
    x += b.w + GAP;
    rowH = Math.max(rowH, b.h);
    return b.all.map((c) => ({ id: c.id, x: Math.round(c.x + dx), y: Math.round(c.y + dy) }));
  });
}
