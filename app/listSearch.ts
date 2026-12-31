// The search on the page with all canvases: every word is somewhere in the name of the thread or of a card.
import type { Listed } from "../shared/model";
import { fold, wordTests } from "./findText";

export type Match = { canvas: Listed; /** Cards that hold a word the name of the thread does not. */ cards: Listed["cards"] };

export function findCanvases(canvases: readonly Listed[], query: string): Match[] {
  const words = wordTests(query);
  if (!words.length) return canvases.map((canvas) => ({ canvas, cards: [] }));
  return canvases.flatMap((canvas) => {
    const title = fold(canvas.title ?? "");
    const rest = words.filter((w) => !w.test(title));
    if (!rest.length) return [{ canvas, cards: [] }];
    const names = canvas.cards.map((c) => fold(c.name));
    if (!rest.every((w) => names.some((n) => w.test(n)))) return [];
    return [{ canvas, cards: canvas.cards.filter((_, i) => rest.some((w) => w.test(names[i] ?? ""))) }];
  });
}

/** `text` cut at the first place of each word. The odd pieces are the found ones. */
export function cutAt(text: string, query: string): string[] {
  const folded = fold(text);
  const places = wordTests(query).map((w) => w.exec(folded)).filter((r) => r !== null).sort((a, b) => a.index - b.index);
  const pieces: string[] = [];
  let at = 0;
  for (const { index, 0: word } of places) {
    if (index < at) continue;
    pieces.push(text.slice(at, index), text.slice(index, index + word.length));
    at = index + word.length;
  }
  return [...pieces, text.slice(at)];
}
