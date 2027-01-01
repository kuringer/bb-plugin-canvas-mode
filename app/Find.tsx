// The search of the canvas: a list of what was found with the words around it. The canvas moves along with the list, and
// the number of a card in the list is the number on the card.
import { useReactFlow, type Viewport } from "@xyflow/react";
import { type KeyboardEvent, type RefObject, useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Snapshot } from "../shared/model";
import { Card, Nothing, placeOf, rowId } from "./FindList";
import { ArrowPins, Pins, Veil } from "./FindMarks";
import { type Area, aim, around, type Place } from "./findCamera";
import { type Hit, samePlace, search } from "./findText";
import { useHost } from "./host";
import { afterPaint, motion } from "./motion";
import type { ArtifactNode } from "./nodes";
import type { Finder } from "./useFind";
import { useFindIndex } from "./useFindIndex";
import "./find.css";

/** The user still types. */
const PAUSE_MS = 180;
const PAINT_MS = 90;
const FLIGHT_MS = 280;
/** A slow computer starts a flight late. */
const LATE_MS = 800;
/** Cards before the list has to be scrolled for more. */
const GROUPS = 40;
/** A page on a surface that has just opened needs a moment. */
const DRAWN_MS = 2000;
const TOP = 58;

const glide = (t: number) => 1 - (1 - t) ** 3;

type Props = {
  finder: Finder;
  snapshot: Snapshot | null;
  folder: string | null;
  nodes: readonly ArtifactNode[];
  root: RefObject<HTMLElement | null>;
  dock: RefObject<HTMLElement | null>;
  handsOn: RefObject<number>;
  goTo(folder: string | null, view: Viewport): void;
};

export function Find({ finder, snapshot, folder, nodes, root, dock, handsOn, goTo }: Props) {
  const { Icon } = useHost();
  const flow = useReactFlow<ArtifactNode>();
  const painter = finder.getPainter();
  const [query, setQuery] = useState(finder.query.current);
  const asked = useDeferredValue(query);
  const { docs, ready } = useFindIndex(snapshot, folder, painter, finder.known, asked);
  const { groups, hits, more } = useMemo(() => search(docs, asked, finder.from), [docs, asked, finder.from]);
  const [now, setNow] = useState<Hit | null>(null);
  const [ring, setRing] = useState<{ hit: Hit; place: Place } | null>(null);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [room, setRoom] = useState(GROUPS);
  const panel = useRef<HTMLElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const latest = useRef({ folder, snapshot, nodes });
  latest.current = { folder, snapshot, nodes };
  /** Where the view is going. A flight the user stops never tells its end, so it also has a time. */
  const goal = useRef<{ view: Viewport; until: number } | null>(null);
  const flight = useRef(0);
  /** The first place waits for a pause in the typing. The cards may be read again meanwhile: then it is the same place in the new text. */
  const soon = useRef<{ timer: number; hit: Hit } | null>(null);
  const later = useCallback((hit: Hit | null, go?: (hit: Hit) => void) => {
    window.clearTimeout(soon.current?.timer);
    const { folder } = latest.current;
    soon.current = hit && go ? { hit, timer: window.setTimeout(() => {
      const next = soon.current;
      soon.current = null;
      // Into another folder meanwhile: the user goes their own way.
      if (next && latest.current.folder === folder) go(next.hit);
    }, PAUSE_MS) } : null;
  }, []);
  /** The last Enter. Any later choice takes its place. */
  const wish = useRef(0);
  /** Keys that came before the results they belong to, in their order. `all` = nothing was found yet, so the first place is known only when every card is read. */
  const pending = useRef<{ steps: number[]; stay: boolean; all: boolean } | null>(null);
  const cards = useMemo(() => new Map(snapshot?.artifacts.map((a) => [a.id, a])), [snapshot]);

  /** The part of the canvas that nothing covers. */
  const area = useCallback((): Area => {
    const { clientWidth: w = 0, clientHeight: h = 0 } = root.current ?? {};
    const p = panel.current;
    const covered = p ? { right: p.offsetLeft + p.offsetWidth, bottom: p.offsetTop + p.offsetHeight } : { right: 0, bottom: 0 };
    if (covered.right > w * 0.7) return { left: 0, top: covered.bottom, right: w, bottom: h };
    return { left: covered.right, top: TOP, right: w, bottom: h - (dock.current?.offsetHeight ?? 0) - 16 };
  }, [root, dock]);

  /** Where the hit is. A card that is not drawn yet, or a page that still loads, gets `patience` ms. */
  const placeOfHit = useCallback(async (hit: Hit, reveal: boolean, patience: number, off: () => boolean) => {
    const until = performance.now() + patience;
    for (;;) {
      const place = await painter.locate(hit, hit.doc.kind === "arrow" ? "text" : hit.doc.kind, reveal);
      if (off() || place !== undefined || performance.now() > until) return place;
      await new Promise((done) => setTimeout(done, 60));
      if (off()) return undefined;
    }
  }, [painter]);

  /** Brings the hit in front of the user: its surface, its place in the card, then the view. */
  const show = useCallback(async (hit: Hit) => {
    const mine = ++flight.current;
    const off = () => mine !== flight.current;
    setRing(null);
    const boxOf = () => {
      const node = latest.current.nodes.find((n) => n.id === hit.doc.id);
      const card = latest.current.snapshot?.artifacts.find((a) => a.id === hit.doc.id);
      return card && { x: node?.position.x ?? card.x, y: node?.position.y ?? card.y, w: card.w, h: card.h };
    };
    const first = boxOf();
    if (!first) return;
    handsOn.current = Date.now();
    const entering = latest.current.folder !== hit.doc.surface;
    const nowhere = { x: 0, y: 0, zoom: 1 };
    const whole = { boxes: [], size: 0 };
    if (entering) {
      goal.current = null;
      goTo(hit.doc.surface, aim(nowhere, area(), first, whole) ?? nowhere);
    }
    const place = await placeOfHit(hit, true, entering ? DRAWN_MS : 0, off);
    if (off()) return;
    const card = boxOf();
    if (!card) return;
    const at = place ?? whole;
    const from = goal.current && goal.current.until > performance.now() ? goal.current.view : flow.getViewport();
    const boxes = at.boxes.map((b) => ({ ...b, x: card.x + b.x, y: card.y + b.y }));
    // The words of an arrow lie far from the card it starts at.
    const to = aim(from, area(), (hit.doc.kind === "arrow" && around(boxes)) || card, { ...at, boxes });
    if (place?.boxes.length) setRing({ hit, place });
    if (!to) return;
    const ms = entering ? 0 : motion(FLIGHT_MS);
    handsOn.current = Date.now() + ms;
    const mission = { view: to, until: performance.now() + ms + LATE_MS };
    goal.current = mission;
    void flow.setViewport(to, ms ? { duration: ms, ease: glide } : undefined).then(() => { if (goal.current === mission) goal.current = null; });
  }, [flow, placeOfHit, handsOn, area, goTo]);

  const choose = useCallback((hit: Hit | undefined) => {
    if (!hit) return;
    pending.current = null;
    wish.current++;
    later(null);
    setNow(hit);
    void show(hit);
  }, [show, later]);
  const at = now ? hits.indexOf(now) : -1;
  /** Without a place the first step down goes to the first one, the first step up to the last. */
  const after = (from: number, by: number) => from < 0 ? (by > 0 ? 0 : hits.length - 1) : (from + by + hits.length) % hits.length;
  /** The results do not belong to the words yet, there are none so far, or the steps before this key still wait. */
  const early = () => asked !== query || (!hits.length && !ready && query.trim() !== "") || pending.current?.stay === false;
  const wait = (steps: number[], stay: boolean) => {
    const before = pending.current;
    if (!before?.stay) pending.current = { steps: [...(before?.steps ?? []), ...steps], stay, all: before?.all || asked === query };
  };
  const step = (by: 1 | -1) => {
    if (early()) wait([by], false);
    else choose(hits[after(at, by)]);
  };

  // After a change of the words the first place, once the user stops typing. After a change of the cards the same place.
  // Before anything else can happen: Enter must never meet new results with the old place, or with none.
  const typed = useRef<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only new results are a reason
  useLayoutEffect(() => {
    const fresh = typed.current !== null && typed.current === asked;
    // The paint of a thousand places would hold back the next letter.
    const paint = window.setTimeout(() => painter.paint(hits, cards), fresh ? PAINT_MS : 0);
    const stop = () => window.clearTimeout(paint);
    if (!fresh && now) {
      const same = samePlace(hits, now);
      if (same) {
        setNow(same);
        if (soon.current) {
          soon.current.hit = same;
          return stop;
        }
        // Written again: the words may have moved inside of the card. The view stays, the user may have gone on.
        const other = same.part.text !== now.part.text;
        const mine = flight.current, off = () => mine !== flight.current;
        if (same.doc.surface === folder) void placeOfHit(same, other, other ? DRAWN_MS : 0, off).then((place) => { if (!off()) setRing(place?.boxes.length ? { hit: same, place } : null); });
        return stop;
      }
    }
    flight.current++;
    // An Enter still on its way to a place that is gone must not close the search.
    wish.current++;
    setRing(null);
    const first = typed.current === null ? undefined : hits[0];
    setNow(first ?? null);
    if (fresh) {
      list.current?.scrollTo({ top: 0 });
      setRoom(GROUPS);
      setOpen(new Set());
      if (hits.length) typed.current = "";
    }
    later(first ?? null, (hit) => void show(hit));
    return stop;
  }, [hits]);
  // The cards of another surface are drawn, or some have been added: they have no paint yet.
  const drawn = nodes.map((n) => n.id).join();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `drawn` is the reason
  useEffect(() => {
    let off = false;
    // React Flow draws them later than it tells.
    afterPaint(() => { if (!off) painter.paint(hits, cards); });
    return () => { off = true; };
  }, [drawn]);
  useEffect(() => () => { flight.current++; wish.current++; later(null); }, [later]);

  useEffect(() => {
    finder.field.current?.focus({ preventScroll: true });
    finder.field.current?.select();
  }, [finder.field]);

  // Never scrollIntoView: it would also move the canvas.
  // biome-ignore lint/correctness/useExhaustiveDependencies: another row, or the same one elsewhere
  useEffect(() => {
    const box = list.current, row = box?.querySelector<HTMLElement>("[aria-selected=true]");
    if (!box || !row) return;
    const head = row.previousElementSibling?.classList.contains("p-find-head") ? row.previousElementSibling as HTMLElement : row;
    const top = head.offsetTop - 6, bottom = row.offsetTop + row.offsetHeight + 6;
    if (top < box.scrollTop) box.scrollTop = top;
    else if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = bottom - box.clientHeight;
  }, [now, groups]);

  // The user scrolls inside of a card: the ring stays at the words. In a page nobody tells, there it goes.
  useEffect(() => {
    const el = root.current;
    if (!el || !ring) return;
    let frame = 0;
    const { hit } = ring;
    const scrolled = (e: Event) => {
      if (frame || !(e.target instanceof Element) || !e.target.closest(".react-flow__node")) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const mine = flight.current;
        if (cards.get(hit.doc.id)?.kind !== "page") void painter.locate(hit, hit.doc.kind === "arrow" ? "text" : hit.doc.kind, false).then((place) => { if (mine === flight.current && place) setRing({ hit, place }); });
      });
    };
    const pressed = (e: Event) => { if (hit.doc.kind === "page" && e.target instanceof Element && e.target.closest(".react-flow__node")) setRing(null); };
    el.addEventListener("scroll", scrolled, true);
    el.addEventListener("pointerdown", pressed, true);
    return () => {
      cancelAnimationFrame(frame);
      el.removeEventListener("scroll", scrolled, true);
      el.removeEventListener("pointerdown", pressed, true);
    };
  }, [ring, root, cards, painter]);

  const stayAt = async (hit: Hit) => {
    const mine = ++wish.current;
    pending.current = null;
    later(null);
    // Enter right after the last letter: the view has not left yet.
    if (ring?.hit !== hit) await show(hit);
    if (mine !== wish.current) return;
    finder.stay(goal.current && goal.current.until > performance.now() ? goal.current.view : undefined);
  };
  const stay = () => {
    if (early()) wait([], true);
    else if (now) void stayAt(now);
    else step(1);
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: only new results are a reason
  useEffect(() => {
    const keys = pending.current;
    if (!keys || asked !== query) return;
    if (!hits.length) {
      if (ready) pending.current = null;
      else keys.all = true;
      return;
    }
    if (keys.all && !ready) return;
    // The first place is marked in a moment. A search opened again marks none until the user types.
    if (at < 0 && typed.current !== null) return;
    const end = keys.steps.reduce(after, typed.current === null ? -1 : 0);
    const hit = hits[Math.max(end, 0)];
    if (keys.stay && hit) void stayAt(hit);
    else choose(hit);
  }, [hits, ready, asked, query, at]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
    const again = (e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "g";
    if (e.key === "Escape") finder.back();
    else if (again) step(e.shiftKey ? -1 : 1);
    else if (plain && !e.shiftKey && e.key === "ArrowDown") step(1);
    else if (plain && !e.shiftKey && e.key === "ArrowUp") step(-1);
    else if (plain && e.key === "Enter" && !(e.target as Element).closest("button")) stay();
    else return e.stopPropagation();
    e.preventDefault();
    e.stopPropagation();
  };

  const written = query.trim() !== "";
  const current = now && groups.findIndex((g) => g.doc.key === now.doc.key);
  const shown = groups.slice(0, Math.max(room, (current ?? 0) + 10));
  const index = useMemo(() => new Map(hits.map((h, i) => [h, i])), [hits]);
  const unfold = useCallback((key: string) => setOpen((old) => new Set(old).add(key)), []);
  const said = !written || asked !== query ? "" : hits.length ? `${hits.length}${more ? " or more" : ""} ${hits.length === 1 ? "place" : "places"}, ${groups.length} ${groups.length === 1 ? "card" : "cards"}` : ready ? "Nothing found" : "";
  if (!root.current) return null;
  return (
    <>
      <Veil groups={groups} on={written && groups.length > 0} />
      <ArrowPins groups={groups} folder={folder} now={now} />
      <Pins groups={groups} folder={folder} nodes={nodes} ring={ring} now={now} choose={choose} />
      {createPortal(
        // The keys work also when the focus is on a button of the panel.
        <search className="p-find nowheel" aria-label="Find on the canvas" ref={panel} onKeyDown={onKeyDown}>
          <div className="p-find-field">
            <Icon name="Search" className="ds-ic" />
            <input
              ref={finder.field}
              type="text"
              role="combobox"
              aria-label="Find on the canvas"
              aria-expanded={hits.length > 0}
              aria-controls="canvas-find-list"
              aria-activedescendant={at >= 0 ? rowId(at) : undefined}
              aria-autocomplete="list"
              placeholder="Find on the canvas"
              autoComplete="off"
              spellCheck={false}
              value={query}
              onChange={(e) => {
                pending.current = null;
                wish.current++;
                typed.current = e.target.value;
                finder.query.current = e.target.value;
                setQuery(e.target.value);
              }}
            />
            {hits.length ? <span className="p-find-count">{at >= 0 ? `${at + 1} / ` : ""}{hits.length}{more ? "+" : ""}</span> : null}
            <button type="button" className="ds-icon-btn" aria-label="Close and go back" title="Close and go back (Esc)" onClick={finder.back}><Icon name="X" className="ds-ic" /></button>
          </div>
          {/* The list keeps the focus in the field. */}
          {/* biome-ignore lint/a11y/noStaticElementInteractions: not a control */}
          <div
            className="p-find-list"
            ref={list}
            onMouseDown={(e) => { if ((e.target as Element).closest("button")) e.preventDefault(); }}
            onScroll={(e) => {
              const { scrollTop, clientHeight, scrollHeight } = e.currentTarget;
              if (room < groups.length && scrollHeight - scrollTop - clientHeight < 600) setRoom(room + GROUPS);
            }}
          >
            <div id="canvas-find-list" role="listbox" aria-label="Places">
              {shown.map((g, i) => (
                <Card key={g.doc.key} group={g} n={i + 1} first={index.get(g.hits[0] as Hit) ?? 0} now={now?.doc.key === g.doc.key ? now : null} open={open.has(g.doc.key)} place={placeOf(g.doc, folder, cards)} choose={choose} unfold={unfold} stay={stay} />
              ))}
            </div>
            {hits.length ? null : <Nothing written={written} busy={!ready || asked !== query} query={query} />}
          </div>
          {hits.length ? <div className="p-find-keys" aria-hidden="true"><span><kbd className="ds-kbd">↑</kbd><kbd className="ds-kbd">↓</kbd>move</span><span><kbd className="ds-kbd">↵</kbd>stay here</span><span><kbd className="ds-kbd">esc</kbd>go back</span></div> : null}
          <span className="p-nav-say" role="status">{said}</span>
        </search>, root.current)}
    </>
  );
}

/** After Enter: 1 step back to where the search began. */
export function BackPill({ finder }: { finder: Finder }) {
  const { Icon } = useHost();
  return (
    <div className="p-find-back">
      <button type="button" onClick={finder.back}><Icon name="ArrowLeft" className="ds-ic" />Back to where you were<kbd className="ds-kbd">esc</kbd></button>
      <button type="button" aria-label="Stay here" title="Stay here" onClick={finder.forget}><Icon name="X" className="ds-ic" /></button>
    </div>
  );
}
