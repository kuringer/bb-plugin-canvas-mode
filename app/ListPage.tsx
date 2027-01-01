// All canvases of all threads, also of those in the archive. A click opens the canvas itself, not the chat.
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Artifact, Listed } from "../shared/model";
import { Thumb } from "./Content";
import { type Look, LookContext, useLook } from "./host";
import { forget, leave, leftAt } from "./listPlace";
import { cutAt, findCanvases, fromFound, type Match } from "./listSearch";
import { day } from "./when";
import "./canvas.css";
import "./organize.css";
import "./list.css";

const GAP = 24;
const TILE_MIN = 300;
/** Between the pictures of 1 canvas. */
const SEAM = 2;
/** Names of found cards under 1 canvas: 1 line, so the rows stay even. */
const NAMES = 2;
/** Pictures start this far from the view. */
const AHEAD = 500;
/** A tile on its way through does not load. */
const PASSING_MS = 150;
const RETRIES = 5;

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

export function ListPage({ canvases, failed, retry, compact, look, load, open }: Props) {
  const [from] = useState(leftAt);
  const [query, setQuery] = useState(from?.query ?? "");
  const asked = useDeferredValue(query);
  const held = useHeld(canvases);
  const found = useMemo(() => findCanvases(held, asked), [held, asked]);
  const scroller = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [grid, columns, width] = useColumns();
  const loaded = canvases !== undefined && width > 0;
  const started = useRef(false);

  useLayoutEffect(() => {
    // Once: a narrow window or a page hidden for a while must not move the user.
    if (!loaded || started.current) return;
    started.current = true;
    forget();
    if (from) {
      scroller.current?.scrollTo(0, from.top);
      const tile = scroller.current?.querySelector(`[data-thread="${CSS.escape(from.threadId)}"]`);
      const button = (from.card && tile?.querySelector<HTMLElement>(`[data-card="${CSS.escape(from.card)}"]`)) || tile?.querySelector<HTMLElement>("button");
      button?.focus({ preventScroll: true });
    } else if (!compact) field.current?.focus({ preventScroll: true });
  }, [loaded, from, compact]);

  const go = (threadId: string, card?: string) => {
    leave({ query, top: scroller.current?.scrollTop ?? 0, threadId, card });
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

/** Agents work while the user looks: a changed canvas keeps its place until the next visit, a new one comes first. */
function useHeld(canvases: readonly Listed[] | undefined) {
  const order = useRef<string[]>([]);
  return useMemo(() => {
    const now = new Map((canvases ?? []).map((c) => [c.threadId, c]));
    order.current = [...new Set([...[...now.keys()].filter((id) => !order.current.includes(id)), ...order.current])];
    return order.current.flatMap((id) => now.get(id) ?? []);
  }, [canvases]);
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
        <time dateTime={new Date(at).toISOString()} title={`Last change: ${new Date(at).toLocaleString()}`}>{day(at)}</time>
        {archived ? <span>Archived</span> : null}
        {canvas.also ? <span title={canvas.also.join("\n")}>Shared with {canvas.also.length > 1 ? `${canvas.also.length} threads` : <Found text={canvas.also[0] ?? ""} query={query} />}</span> : null}
      </small>
    </>
  );
  return (
    <li data-thread={threadId} data-gone={gone || undefined}>
      {gone ? <div className="p-list-open">{inside}<p>bb no longer has this thread, so its canvas cannot be opened.</p></div>
        : <button type="button" className="p-list-open" onClick={() => open(threadId)}>{inside}</button>}
      {cards.length && !gone ? (
        <ul className="p-list-names" aria-label="Found cards">
          {cards.slice(0, NAMES).map((c) => <li key={c.id}><button type="button" data-card={c.id} title={`Open at ${c.name}`} aria-label={c.name} onClick={() => open(threadId, c.id)}><Found text={fromFound(c.name, query)} query={query} /></button></li>)}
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

type CoverProps = Pick<TileProps, "width" | "scroller" | "load"> & { canvas: Listed };
/** Only what is close to the view is alive, the contents may be large. */
function Cover({ canvas, width, scroller, load }: CoverProps) {
  const { Icon } = useLook();
  const ref = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let timer = 0;
    const observer = new IntersectionObserver((entries) => {
      // Out and in again before the browser called: only the last one is true now.
      const last = entries.at(-1);
      window.clearTimeout(timer);
      if (!last?.isIntersecting) return setNear(false);
      const { boundingClientRect: tile, rootBounds: area } = last;
      if (!area || (tile.bottom > area.top + AHEAD && tile.top < area.bottom - AHEAD)) setNear(true);
      else timer = window.setTimeout(() => setNear(true), PASSING_MS);
    }, { root: scroller.current, rootMargin: `${AHEAD}px 0px` });
    observer.observe(el);
    return () => { observer.disconnect(); window.clearTimeout(timer); };
  }, [scroller]);
  const height = Math.round(width * 0.6);
  return (
    <span ref={ref} className="p-list-pic" style={{ height, gap: SEAM }} onLoadCapture={ready} onLoadedMetadataCapture={ready}>
      <Icon name="canvas-mode/canvas" className="ds-ic" />
      {near ? <Pictures canvas={canvas} width={width} height={height} load={load} /> : null}
    </span>
  );
}

/** A page, an image or a video shows only when it is there, not as a white or black box before. */
const ready = (e: React.SyntheticEvent) => (e.target as Element).closest(".p-thumb")?.setAttribute("data-ready", "");

/** The file of an image or a video that did not come is asked for again, the same as the cards. */
function Picture({ card, w, h }: { card: Artifact; w: number; h: number }) {
  const [tries, setTries] = useState(0);
  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const again = () => {
    if (tries >= RETRIES || (card.kind !== "image" && card.kind !== "video")) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setTries(tries + 1), 1000 * 2 ** tries);
  };
  return <span style={{ display: "contents" }} onErrorCapture={again}><Thumb key={tries} artifact={card} w={w} h={h} cover /></span>;
}

/** Up to 3 cards, the first one big. A component of its own: React keeps the last state of a living one, here megabytes. */
function Pictures({ canvas: { threadId, covers }, width, height, load }: Pick<CoverProps, "canvas" | "width" | "load"> & { height: number }) {
  const [cards, setCards] = useState<Artifact[]>();
  const wanted = covers.map((c) => `${c.id}:${c.rev}`).join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `wanted` is what `covers` says, a new list with the same cards is no reason to load
  useEffect(() => {
    let stale = false, timer = 0;
    const read = (retries: number) => load(threadId, covers).then((next) => {
      if (!stale) setCards(covers.flatMap(({ id }) => next.find((c) => c.id === id) ?? []));
    }, () => {
      if (stale) return;
      // An empty place for now, the canvas opens all the same. The old pictures may show a deleted card.
      setCards(undefined);
      if (retries) timer = window.setTimeout(() => void read(retries - 1), 1000 * 2 ** (RETRIES - retries));
    });
    void read(RETRIES);
    return () => { stale = true; window.clearTimeout(timer); };
  }, [threadId, wanted, load]);
  if (!cards) return null;
  const big = covers.length > 1 ? Math.round(width * 0.62) : width;
  const small = covers.length > 2 ? Math.floor((height - SEAM) / 2) : height;
  return cards.map((card, i) => <Picture key={`${card.id}:${card.rev}`} card={card} w={i ? width - big - SEAM : big} h={i ? small : height} />);
}
