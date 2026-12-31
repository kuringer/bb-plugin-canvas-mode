// The list of the search: 1 card with the places in it, each with the words around.
import { memo, type ReactNode } from "react";
import { type Doc, type Group, type Hit, snippet } from "./findText";

/** Rows of 1 card before the rest is folded. */
const ROWS = 4;
export const rowId = (i: number) => `canvas-find-${i}`;

/** What stands at the end of the name: the folder when the card is not on the open surface, else its kind. */
export function placeOf(doc: Doc, folder: string | null, cards: ReadonlyMap<string, { title: string }>) {
  if (doc.surface !== folder) return doc.surface === null ? "on the canvas" : `in ${cards.get(doc.surface)?.title ?? "a folder"}`;
  return doc.kind;
}

export function Nothing({ written, busy, query }: { written: boolean; busy: boolean; query: string }) {
  if (written && busy) return <div className="p-find-none">Searching…</div>;
  if (written) return <div className="p-find-none"><strong>Nothing with “{query.trim()}”</strong>Try a shorter part of the word. Pictures, videos and sounds are found only by their name and comments.</div>;
  return <div className="p-find-none"><strong>What do you remember?</strong>A part of a word will do, with or without accents. Pages, tables, notes, comments and closed folders are searched too.</div>;
}

const WHERE: Partial<Record<Hit["part"]["in"], string>> = { comment: "Comment", arrow: "Arrow" };
function Words({ hit }: { hit: Hit }): ReactNode {
  const [before, match, after] = snippet(hit);
  return <>{before}<mark>{match}</mark>{after}</>;
}

/** 1 card in the list. Words in its name are marked in the name, the other places have their rows. */
export const Card = memo(function Card({ group: { doc, hits }, n, first, now, open, place, choose, unfold, stay }: {
  group: Group; n: number;
  /** The number of its first hit. */
  first: number;
  now: Hit | null; open: boolean; place: string;
  choose(hit: Hit): void; unfold(key: string): void; stay(): void;
}) {
  const named = hits.filter((h) => h.part.in === "title");
  const rows = hits.slice(named.length);
  const all = open || rows.length <= ROWS + 1 || (now !== null && rows.indexOf(now) >= ROWS);
  const [name] = named;
  const inName = now?.part.in === "title" ? now : null;
  const head = (
    <>
      <i className="p-find-no">{n}</i>
      <b>{name ? <Words hit={inName ?? name} /> : doc.title}</b>
      <small>{place}</small>
    </>
  );
  // biome-ignore lint/a11y/useSemanticElements: a group of a listbox
  return <div role="group" aria-label={doc.title} className="p-find-card" data-kind={doc.kind}>
    {name ? (
      <button type="button" role="option" tabIndex={-1} id={rowId(first + (inName ? named.indexOf(inName) : 0))} aria-selected={!!inName} className="p-find-head" onClick={() => choose(name)} onDoubleClick={stay}>{head}</button>
    ) : <div className="p-find-head">{head}</div>}
    {(all ? rows : rows.slice(0, ROWS)).map((h, i) => {
      const where = WHERE[h.part.in];
      return (
        <button key={`${h.part.in}${h.part.ref ?? ""}:${h.start}`} type="button" role="option" tabIndex={-1} id={rowId(first + named.length + i)} aria-selected={h === now} className="p-find-row" onClick={() => choose(h)} onDoubleClick={stay}>
          {where ? <small>{where}: </small> : null}<Words hit={h} />
        </button>
      );
    })}
    {all ? null : <button type="button" tabIndex={-1} className="p-find-more" onClick={() => unfold(doc.key)}>{rows.length - ROWS} more here</button>}
  </div>;
});
