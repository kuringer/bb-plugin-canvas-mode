// Finding words the way people remember them: without accents and capitals, a part of a word, another ending of it.
import type { Kind } from "../shared/model";
import { CELL, LINE } from "../shared/pageText";

/** 1 text of a card. `fold` has the same length as `text`, so a place in one is the place in the other. */
export type Part = { in: "title" | "text" | "comment" | "arrow"; text: string; fold: string; /** The comment. */ ref?: number };
/** Everything that can be found on 1 card or arrow. `id` = the card to show. */
export type Doc = { key: string; id: string; surface: string | null; kind: Kind | "arrow"; title: string; parts: readonly Part[] };
export type Hit = { doc: Doc; part: Part; start: number; end: number };
export type Group = { doc: Doc; hits: Hit[] };
export type Found = { groups: Group[]; hits: Hit[]; /** There is more than the list can hold. */ more: boolean };

const PART_MAX = 200;
const HITS_MAX = 2000;
const NOTHING: Found = { groups: [], hits: [], more: false };

const plain = (c: string) => {
  if (/\s/.test(c)) return " ";
  if (/[‘’‚‛]/.test(c)) return "'";
  if (/[“”„‟«»]/.test(c)) return '"';
  if (/[‐-―−]/.test(c)) return "-";
  // Latin, Greek and Cyrillic only: other scripts would lose letters, not accents.
  return /[\u00c0-\u052f\u1e00-\u1fff]/.test(c) ? c.normalize("NFD")[0] ?? c : c;
};
export function fold(text: string): string {
  const ascii = text.replace(/[^\x20-\x7e]/g, (c) => (c === LINE || c === CELL ? c : plain(c)));
  const low = ascii.toLowerCase();
  // A few capitals are longer in small letters.
  return low.length === text.length ? low : Array.from({ length: text.length }, (_, i) => ascii[i]?.toLowerCase()[0] ?? " ").join("");
}

/** Endings of Slovak and Czech words, without accents. The rest of the word has to stay the same. */
const ENDINGS = "(?:a|ach|am|ami|e|eho|ej|em|emu|i|ia|iach|iam|ich|ie|im|imi|iou|iu|mi|o|och|om|ou|ov|ovi|u|y|ych|ym|ymi)?(?![a-z0-9])";
const quoted = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Accents typed as marks of their own, as in names of files from a Mac. */
const MARKS = "[\u0300-\u036f]*";

/** Texts are not composed, that would move their places: a letter of parts is found both ways. */
const letter = (c: string) => {
  const parts = c.normalize("NFD");
  return parts === c ? quoted(c) : `(?:${c}|${parts})`;
};

function wordPattern(word: string, loose: boolean): string {
  // 1250 is also 1 250 and 1,250.
  if (/^\d{4,}$/.test(word)) return word.replace(/\B(?=(\d{3})+$)/g, "[ .,']?");
  const letters = (s: string) => [...s].map((c) => letter(c) + (loose ? MARKS : "")).join("");
  if (!/^[a-z]{3,}[aeiouy]$/.test(word)) return letters(word);
  return `(?:${letters(word)}|${letters(word.slice(0, -1))}${ENDINGS})`;
}
/** Composed first. Taking all letters apart would also split scripts whose letters are no accents. */
const wordsOf = (query: string) => fold(query.normalize("NFC").replace(/(\d)[ \u00a0](?=\d{3}(?!\d))/g, "$1")).replace(/[\u0300-\u036f]/g, "").split(" ").filter(Boolean);

type Matcher = { phrase: RegExp; loosePhrase: RegExp; words: RegExp[] };
function matcher(query: string): Matcher | null {
  const words = wordsOf(query);
  if (!words.length) return null;
  const phrase = (loose: boolean) => new RegExp(words.map((w) => wordPattern(w, loose)).join(" +"), "g");
  return { phrase: phrase(false), loosePhrase: phrase(true), words: words.map((w) => new RegExp(wordPattern(w, true))) };
}
/** For the search of canvases: 1 test per word of the query, all of them for a folded text. */
export const wordTests = (query: string) => matcher(query)?.words ?? [];
const hasMarks = (s: string) => /[\u0300-\u036f]/.test(s);

function phrasesIn(doc: Doc, part: Part, m: Matcher): Hit[] {
  const re = hasMarks(part.fold) ? m.loosePhrase : m.phrase;
  const hits: Hit[] = [];
  re.lastIndex = 0;
  for (let r = re.exec(part.fold); r && hits.length < PART_MAX; r = re.exec(part.fold)) hits.push({ doc, part, start: r.index, end: r.index + r[0].length });
  return hits;
}
/** All the words in any order, in 1 paragraph or 1 row of a table. */
function wordsIn(doc: Doc, part: Part, m: Matcher): Hit[] {
  const hits: Hit[] = [];
  let at = 0;
  for (const line of part.fold.split(LINE)) {
    const all = m.words.map((w) => w.exec(line));
    if (all.every((r) => r !== null)) {
      const start = Math.min(...all.map((r) => r.index)), end = Math.max(...all.map((r) => r.index + r[0].length));
      hits.push({ doc, part, start: at + start, end: at + end });
      if (hits.length === PART_MAX) break;
    }
    at += line.length + 1;
  }
  return hits;
}

/** `docs` are in the order in which the user would read them. Cards on the open surface go first, then those with exactly this name. */
export function search(docs: readonly Doc[], query: string, here: string | null): Found {
  const m = matcher(query);
  if (!m) return NOTHING;
  const run = (find: typeof phrasesIn) => docs.map((doc): Group => ({ doc, hits: doc.parts.flatMap((p) => find(doc, p, m)) })).filter((g) => g.hits.length);
  let groups = run(phrasesIn);
  if (!groups.length && m.words.length > 1) groups = run(wordsIn);
  const name = fold(query).trim();
  const rank = (d: Doc) => (d.surface === here ? 0 : 2) + (fold(d.title).trim() === name ? 0 : 1);
  groups.sort((a, b) => rank(a.doc) - rank(b.doc));
  let more = groups.some((g) => g.hits.length >= PART_MAX), count = 0;
  groups = groups.flatMap((g) => {
    const hits = g.hits.slice(0, HITS_MAX - count);
    more ||= hits.length < g.hits.length;
    count += hits.length;
    return hits.length ? [{ doc: g.doc, hits }] : [];
  });
  return { groups, hits: groups.flatMap((g) => g.hits), more };
}

/** The paragraph or row around a hit. */
const lineOf = ({ part: { text }, start, end }: Hit) => text.slice(text.lastIndexOf(LINE, start - 1) + 1, text.indexOf(LINE, end) < 0 ? text.length : text.indexOf(LINE, end));
/** The same place in new results: the closest hit in the same paragraph, which may have moved, else the closest one in the same text. */
export function samePlace(hits: readonly Hit[], old: Hit): Hit | undefined {
  const line = lineOf(old);
  let best: Hit | undefined, bestScore: readonly [number, number] = [2, 0];
  for (const h of hits) {
    if (h.doc.key !== old.doc.key || h.part.in !== old.part.in || h.part.ref !== old.part.ref) continue;
    const away = Math.abs(h.start - old.start);
    const other = lineOf(h) === line ? 0 : 1;
    if (other < bestScore[0] || (other === bestScore[0] && away < bestScore[1])) [best, bestScore] = [h, [other, away]];
  }
  return best;
}

const BEFORE = 36, AFTER = 90;
const show = (s: string) => s.replaceAll(CELL, " · ").replace(/\s+/g, " ");
/** The words with what stands around them in the same paragraph or row. */
export function snippet({ part: { text }, start, end }: Hit): [before: string, match: string, after: string] {
  const from = text.lastIndexOf(LINE, start - 1) + 1;
  const to = text.indexOf(LINE, end) < 0 ? text.length : text.indexOf(LINE, end);
  let a = from, b = to;
  if (start - from > BEFORE) {
    const space = text.slice(start - BEFORE, start).search(/\s/);
    a = space < 0 ? start - BEFORE : start - BEFORE + space + 1;
  }
  if (to - end > AFTER) {
    const space = text.slice(end, end + AFTER).search(/\s\S*$/);
    b = space < 0 ? end + AFTER : end + space;
  }
  return [(a > from ? "…" : "") + show(text.slice(a, start)).trimStart(), show(text.slice(start, end)), show(text.slice(end, b)).trimEnd() + (b < to ? "…" : "")];
}
