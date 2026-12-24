// Which arrows a surface shows and where they run. An arrow belongs to its cards: a card in a folder is reached at the folder.
import { getBezierPath, Position } from "@xyflow/react";
import type { Artifact, Box, Link } from "../shared/model";

export const keyOf = (from: string, to: string) => `${from}>${to}`;
/** 1 line on the surface. `links` = the arrows it stands for: more cards of a folder may lead to the same card. */
export type Shown = { key: string; from: string; to: string; links: Link[]; /** An end lies in a folder: the line shows only the way to it. */ inside: boolean };

/** `here` = what the surface shows. Inside a folder those that lead out of it are not drawn. */
export function shownLinks(links: readonly Link[], artifacts: readonly Pick<Artifact, "id" | "parent">[], here: ReadonlySet<string>): Shown[] {
  const parents = new Map(artifacts.map((a) => [a.id, a.parent]));
  const end = (id: string) => {
    const parent = parents.get(id) ?? null;
    return here.has(id) ? id : parent !== null && here.has(parent) ? parent : null;
  };
  const out = new Map<string, Shown>();
  for (const link of links) {
    const from = end(link.from), to = end(link.to);
    if (from === null || to === null || from === to) continue;
    const key = keyOf(from, to);
    const inside = from !== link.from || to !== link.to;
    const same = out.get(key);
    if (same) {
      same.links.push(link);
      same.inside &&= inside;
    } else out.set(key, { key, from, to, links: [link], inside });
  }
  return [...out.values()];
}

/** Room between the line and the card, for the tip of the arrow. */
const ROOM = 5;
/** Two arrows between the same cards, there and back, run side by side. */
const APART = 14;
const middle = (at: number, size: number, shift: number) => at + size / 2 + Math.max(-size / 2, Math.min(size / 2, shift));

/** From the side of one card to the facing side of the other, on the axis where they are further apart. */
export function pathOf(a: Box, b: Box, twoWay = false) {
  const gapX = Math.max(b.x - a.x - a.w, a.x - b.x - b.w);
  const gapY = Math.max(b.y - a.y - a.h, a.y - b.y - b.h);
  const shift = twoWay ? APART : 0;
  if (gapX >= gapY) {
    const right = b.x + b.w / 2 >= a.x + a.w / 2;
    const by = right ? shift : -shift;
    const x = right ? b.x - ROOM : b.x + b.w + ROOM, y = middle(b.y, b.h, by);
    const [d, midX, midY] = getBezierPath({
      sourceX: right ? a.x + a.w + ROOM : a.x - ROOM, sourceY: middle(a.y, a.h, by), sourcePosition: right ? Position.Right : Position.Left,
      targetX: x, targetY: y, targetPosition: right ? Position.Left : Position.Right,
    });
    return { d, tip: { x, y, angle: right ? 0 : 180 }, mid: { x: midX, y: midY } };
  }
  const down = b.y + b.h / 2 >= a.y + a.h / 2;
  const by = down ? -shift : shift;
  const x = middle(b.x, b.w, by), y = down ? b.y - ROOM : b.y + b.h + ROOM;
  const [d, midX, midY] = getBezierPath({
    sourceX: middle(a.x, a.w, by), sourceY: down ? a.y + a.h + ROOM : a.y - ROOM, sourcePosition: down ? Position.Bottom : Position.Top,
    targetX: x, targetY: y, targetPosition: down ? Position.Top : Position.Bottom,
  });
  return { d, tip: { x, y, angle: down ? 90 : -90 }, mid: { x: midX, y: midY } };
}
