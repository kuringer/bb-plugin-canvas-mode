// The search on the page with all canvases: every word is somewhere in the name of a thread that has the canvas or of a card.
import type { Listed } from "../shared/model";
import { fold, wordTests } from "./findText";

export type Match = { canvas: Listed; /** Cards that hold a word the name of the thread does not. */ cards: Listed["cards"] };

export function findCanvases(canvases: readonly Listed[], query: string): Match[] {
  const words = wordTests(query);
  if (!words.length) return canvases.map((canvas) => ({ canvas, cards: [] }));
  return canvases.flatMap((canvas) => {
    const title = fold([canvas.title ?? "", ...(canvas.also ?? [])].join("\n"));
    const rest = words.filter((w) => !w.test(title));
    if (!rest.length) return [{ canvas, cards: [] }];
    const names = canvas.cards.map((c) => fold(c.name));
    if (!rest.every((w) => names.some((n) => w.test(n)))) return [];
    return [{ canvas, cards: canvas.cards.filter((_, i) => rest.some((w) => w.test(names[i] ?? ""))) }];
  });
}

/** The start of a long name goes away before the found word, so a narrow place still shows the word. */
const BEFORE = 12;
export function fromFound(text: string, query: string) {
  const start = cutAt(text, query)[0] ?? "";
  if (start.length === text.length || start.length <= BEFORE) return text;
  const from = start.indexOf(" ", start.length - BEFORE) + 1;
  return `…${text.slice(from || start.length)}`;
}

/** `text` cut at the first place of each word. The odd pieces are the found ones. */
export function cutAt(text: string, query: string): string[] {
  const folded = fold(text);
  const places = wordTests(query).flatMap((w) => {
    const hit = w.exec(folded);
    return hit ? [[hit.index, hit.index + hit[0].length] as const] : [];
  }).sort(([a], [b]) => a - b);
  const pieces: string[] = [];
  let at = 0;
  for (const [start, end] of places) {
    // Words may lie over each other: "map mapa" is 1 place.
    if (start < at) {
      if (end > at) pieces.push(`${pieces.pop()}${text.slice(at, end)}`);
    } else pieces.push(text.slice(at, start), text.slice(start, end));
    at = Math.max(at, end);
  }
  return [...pieces, text.slice(at)];
}
