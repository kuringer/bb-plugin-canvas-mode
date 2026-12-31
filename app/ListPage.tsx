// All canvases of all threads, also of those in the archive. A click opens the canvas itself, not the chat.
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Artifact, Listed } from "../shared/model";
import { Thumb } from "./Content";
import { type Look, LookContext, useLook } from "./host";
import { cutAt, findCanvases, type Match } from "./listSearch";
import { when } from "./when";
import "./canvas.css";
import "./organize.css";
import "./list.css";

const GAP = 24;
const TILE_MIN = 270;
/** Between the pictures of 1 canvas. */
const SEAM = 2;
/** Names of found cards under 1 canvas. */
const NAMES = 3;

type Props = {
  /** undefined while it loads. */
  canvases: readonly Listed[] | undefined;
  failed: boolean;
  retry(): void;
  /** A phone shows no canvas: a tap opens the chat. */
  compact: boolean;
  look: Look;
  load(threadId: string, cards: Listed["covers"]): Promise<Artifact[]>;
  open(threadId: string, card?: string): void;
};

/** Where the user left the list for a canvas. The way back starts there, a later visit starts anew. */
let left: { query: string; top: number; threadId: string } | null = null;

export function ListPage({ canvases, failed, retry, compact, look, load, open }: Props) {
  const [from] = useState(left);
  const [query, setQuery] = useState(from?.query ?? "");
  const asked = useDeferredValue(query);
  const found = useMemo(() => findCanvases(canvases ?? [], asked), [canvases, asked]);
  const scroller = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [grid, columns, width] = useColumns();
  const loaded = canvases !== undefined && width > 0;

  useLayoutEffect(() => {
    if (!loaded) return;
    left = null;
    if (from) {
      scroller.current?.scrollTo(0, from.top);
      scroller.current?.querySelector<HTMLElement>(`[data-thread="${CSS.escape(from.threadId)}"] button`)?.focus({ preventScroll: true });
    } else if (!compact) field.current?.focus({ preventScroll: true });
  }, [loaded, from, compact]);

  const go = (threadId: string, card?: string) => {
    left = { query, top: scroller.current?.scrollTop ?? 0, threadId };
    open(threadId, card);
  };
  const clear = () => {
    setQuery("");
    field.current?.focus();
  };

  return (
    <LookContext.Provider value={look}>
      <div className="ds p-list" ref={scroller} data-compact={compact || undefined}>
        {canvases?.length ? (
          <search className="p-list-bar">
            <label className="p-list-field">
              <look.Icon name="Search" className="ds-ic" />
              <input ref={field} type="text" value={query} placeholder="Search threads and cards" aria-label="Search threads and cards" autoComplete="off" spellCheck={false}
                onChange={(e) => { setQuery(e.target.value); scroller.current?.scrollTo(0, 0); }}
                onKeyDown={(e) => { if (e.key === "Escape" && query) { e.stopPropagation(); clear(); } }} />
              {query ? <button type="button" className="ds-icon-btn" aria-label="Clear the search" onClick={clear}><look.Icon name="X" className="ds-ic" /></button> : null}
            </label>
            <span className="ds-meta" role="status">{asked.trim() ? `${found.length} of ${canvases.length}` : `${canvases.length} ${canvases.length === 1 ? "canvas" : "canvases"}`}</span>
          </search>
        ) : null}
        {compact && canvases?.length ? <p className="ds-meta p-list-hint">Canvases open on a computer. Here a tap opens the chat of the thread.</p> : null}
        <ul ref={grid} className="p-list-grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gap: `${GAP + 4}px ${GAP}px` }}>
          {width ? found.map((match) => <Tile key={match.canvas.threadId} match={match} query={asked} width={width} scroller={scroller} load={load} open={go} />) : null}
        </ul>
        {canvases && !found.length ? (
          <div className="ds-empty">
            <h2>{canvases.length ? "Nothing found" : "No canvases yet"}</h2>
            <p>{canvases.length ? "No thread and no card has these words in its name." : "Ask for a canvas in any chat. It shows up here with its first card and stays here when you archive the thread."}</p>
            {canvases.length ? <button type="button" className="ds-btn" onClick={clear}>Clear the search</button> : null}
          </div>
        ) : null}
        {!canvases && failed ? (
          <div className="ds-empty">
            <h2>The canvases did not load</h2>
            <p>They are safe, only the list is missing.</p>
            <button type="button" className="ds-btn" onClick={retry}>Try again</button>
          </div>
        ) : null}
      </div>
    </LookContext.Provider>
  );
}

/** The pictures are drawn for an exact width, so the columns are counted here and not in CSS. */
function useColumns() {
  const ref = useRef<HTMLUListElement>(null);
  const [all, setAll] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setAll(el.clientWidth);
    const observer = new ResizeObserver(() => setAll(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const columns = Math.max(1, Math.floor((all + GAP) / (TILE_MIN + GAP)));
  return [ref, columns, Math.floor((all - (columns - 1) * GAP) / columns)] as const;
}

type TileProps = { match: Match; query: string; width: number; scroller: React.RefObject<HTMLDivElement | null>; load: Props["load"]; open: Props["open"] };
function Tile({ match: { canvas, cards }, query, width, scroller, load, open }: TileProps) {
  const { threadId, title, archived, at } = canvas;
  const count = canvas.cards.length;
  const gone = title === null;
  const inside = (
    <>
      <Cover canvas={canvas} width={width} scroller={scroller} load={load} />
      <strong title={title ?? undefined}><Found text={title ?? "Thread not found"} query={gone ? "" : query} /></strong>
      <small>
        <span>{count} {count === 1 ? "card" : "cards"}</span>
        <time dateTime={new Date(at).toISOString()} title={`Last change: ${new Date(at).toLocaleString()}`}>{when(at)}</time>
        {archived ? <span className="ds-tag ds-tag-neutral">Archived</span> : null}
      </small>
    </>
  );
  return (
    <li data-thread={threadId} data-gone={gone || undefined}>
      {gone ? <div className="p-list-open">{inside}<p>bb no longer has this thread, so its canvas cannot be opened.</p></div>
        : <button type="button" className="p-list-open" onClick={() => open(threadId)}>{inside}</button>}
      {cards.length && !gone ? (
        <ul className="p-list-names" aria-label="Found cards">
          {cards.slice(0, NAMES).map((c) => <li key={c.id}><button type="button" title={`Open at ${c.name}`} onClick={() => open(threadId, c.id)}><Found text={c.name} query={query} /></button></li>)}
          {cards.length > NAMES ? <li className="ds-meta">+{cards.length - NAMES}</li> : null}
        </ul>
      ) : null}
    </li>
  );
}

function Found({ text, query }: { text: string; query: string }) {
  // biome-ignore lint/suspicious/noArrayIndexKey: pieces of 1 text in their order
  return cutAt(text, query).map((piece, i) => (i % 2 ? <mark key={i}>{piece}</mark> : piece));
}

/** Up to 3 cards: the first one big. Only what is close to the view is alive, the contents may be large. */
function Cover({ canvas: { threadId, covers }, width, scroller, load }: Pick<TileProps, "width" | "scroller" | "load"> & { canvas: Listed }) {
  const ref = useRef<HTMLSpanElement>(null);
  const { Icon } = useLook();
  const [near, setNear] = useState(false);
  const [cards, setCards] = useState<Artifact[]>();
  const wanted = covers.map((c) => `${c.id}:${c.rev}`).join();
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(([entry]) => setNear(entry?.isIntersecting ?? false), { root: scroller.current, rootMargin: "500px 0px" });
    observer.observe(el);
    return () => observer.disconnect();
  }, [scroller]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `wanted` is what `covers` says, a new list with the same cards is no reason to load
  useEffect(() => {
    if (!near) return;
    let stale = false;
    // A picture that did not load leaves an empty place, the canvas opens all the same.
    load(threadId, covers).then((next) => { if (!stale) setCards(covers.flatMap(({ id }) => next.find((c) => c.id === id) ?? [])); }, () => {});
    return () => { stale = true; };
  }, [near, threadId, wanted, load]);

  const height = Math.round(width * 0.6);
  const shown = near ? cards : undefined;
  const big = covers.length > 1 ? Math.round(width * 0.62) : width;
  const small = covers.length > 2 ? Math.floor((height - SEAM) / 2) : height;
  return (
    <span ref={ref} className="p-list-pic" style={{ height, gap: SEAM }}>
      {shown ? shown.map((card, i) => <Thumb key={card.id} artifact={card} w={i ? width - big - SEAM : big} h={i ? small : height} />) : <Icon name="canvas-mode/canvas" className="ds-ic" />}
    </span>
  );
}
