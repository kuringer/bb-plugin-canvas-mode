// The strip of cards over the message box (setting "Experimental navigation"): where the user is, where an arrow goes and what they have seen.
import { useOnViewportChange, useReactFlow } from "@xyflow/react";
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Box, Snapshot } from "../shared/model";
import type { Client } from "./host";
import { afterPaint, motion } from "./motion";
import { Nav } from "./Nav";
import type { Mark } from "./NewDot";
import { inView, isLeft, stepFrom, ticksOf } from "./navTicks";
import type { ArtifactNode } from "./nodes";
import type { useFraming } from "./useFraming";
import { useNews } from "./useNews";

/** On fewer cards the canvas itself is quicker. */
const MIN_CARDS = 4;
const FLIGHT_MS = 520;
/** So long a card lies readable before a user who is there: then it is seen. */
const LOOK_MS = 2000;
const HERE_MS = 5000;
const READABLE_ZOOM = 0.5;
const slowEnds = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

type Options = {
  on: boolean;
  client: Client;
  threadId: string;
  snapshot: Snapshot | null;
  /** The open folder. */
  folder: string | null;
  /** The card in the full view. */
  full: string | null;
  /** The only marked card. */
  marked: string | undefined;
  root: RefObject<HTMLElement | null>;
  dock: RefObject<HTMLElement | null>;
  handsOn: RefObject<number>;
  frameCard: ReturnType<typeof useFraming>["frameCard"];
  /** Goes to cards on any surface. */
  showCards(ids: readonly string[]): void;
};

export function useNav({ on, client, threadId, snapshot, folder, full, marked, root, dock, handsOn, frameCard, showCards }: Options) {
  const flow = useReactFlow<ArtifactNode>();
  const { news, see } = useNews({ client, threadId, on, version: snapshot?.version });
  const all = snapshot?.artifacts;
  const { ticks, width } = useMemo(() => ticksOf(on ? (all ?? []).filter((a) => a.parent === folder) : []), [on, all, folder]);
  const unseen = useMemo(() => (all ?? []).filter((a) => (news[a.id]?.state ?? "seen") !== "seen"), [all, news]);
  /** The dots. A folder has one for the cards in it. */
  const marks = useMemo(() => {
    const found = new Map<string, Mark>();
    for (const a of unseen) {
      const state = news[a.id]?.state === "new" ? "new" : "changed";
      found.set(a.id, state);
      if (a.parent !== null && found.get(a.parent) !== "new") found.set(a.parent, state);
    }
    return found;
  }, [unseen, news]);

  /** The card the user went to, until they leave it. */
  const [current, setCurrent] = useState<string | null>(null);
  const landing = useRef(0);
  const at = useRef({ ticks, current, unseen, folder });
  at.current = { ticks, current, unseen, folder };

  /** The free part of the canvas, in its coordinates. */
  const view = useCallback((): Box => {
    const { x, y, zoom } = flow.getViewport();
    const area = root.current;
    return { x: -x / zoom, y: -y / zoom, w: (area?.clientWidth ?? 1) / zoom, h: Math.max(1, (area?.clientHeight ?? 1) - (dock.current?.offsetHeight ?? 0)) / zoom };
  }, [flow, root, dock]);
  /** Which lines are in view: straight to the page, a moving canvas must not draw the strip anew. */
  const waiting = useRef(false);
  const showView = useCallback(() => {
    if (waiting.current) return;
    waiting.current = true;
    requestAnimationFrame(() => {
      waiting.current = false;
      const lines = dock.current?.querySelectorAll<HTMLElement>(".p-nav-tick");
      if (!lines?.length) return;
      const now = view();
      const { ticks, current } = at.current;
      for (const [i, { card }] of ticks.entries()) lines[i]?.toggleAttribute("data-in", inView(card, now));
      root.current?.querySelector<HTMLElement>("[data-hinted]")?.style.setProperty("--p-zoom", String(flow.getZoom()));
      const mine = ticks.find((t) => t.card.id === current);
      if (mine && Date.now() > landing.current && isLeft(mine.card, now)) setCurrent(null);
    });
  }, [root, dock, flow, view]);
  useOnViewportChange({ onChange: on ? showView : undefined, onEnd: on ? showView : undefined });

  const jump = useCallback((id: string) => {
    const card = at.current.ticks.find((t) => t.card.id === id)?.card;
    if (!card) return;
    handsOn.current = Date.now();
    setCurrent(id);
    // A folder is seen when its cards are.
    see([id]);
    const ms = motion(FLIGHT_MS);
    landing.current = Date.now() + ms + 50;
    frameCard(card, FLIGHT_MS, slowEnds);
  }, [handsOn, frameCard, see]);
  const step = useCallback((by: 1 | -1) => {
    const next = stepFrom(at.current.ticks, at.current.current, by, view());
    if (next) jump(next.id);
  }, [jump, view]);
  /** First the ones on this surface from here on, then in folders. */
  const nextNew = useCallback(() => {
    const { ticks, current, unseen, folder } = at.current;
    const here = ticks.filter((t) => unseen.includes(t.card));
    const from = ticks.find((t) => t.card.id === current)?.at ?? -1;
    const next = (here.find((t) => t.at > from) ?? here[0])?.card ?? unseen.find((a) => a.parent !== folder);
    if (!next) return;
    if (next.parent === folder) return jump(next.id);
    landing.current = Date.now() + motion(FLIGHT_MS) + 200;
    showCards([next.id]);
    see([next.id]);
    // The change of the surface forgets where the user was.
    afterPaint(() => setCurrent(next.id));
  }, [jump, showCards, see]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: another surface is another strip
  useEffect(() => setCurrent(null), [folder]);
  const looked = full ?? marked;
  useEffect(() => {
    if (!on || !looked) return;
    setCurrent(looked);
    landing.current = Date.now() + FLIGHT_MS;
    see([looked]);
  }, [on, looked, see]);

  // New cards the user reads without a click on the strip.
  const reads = on && !full && unseen.some((a) => a.parent === folder);
  useEffect(() => {
    if (!reads) return;
    let active = 0;
    const here = () => { active = Date.now(); };
    const since = new Map<string, number>();
    const watch = window.setInterval(() => {
      const now = Date.now();
      const reading = document.hasFocus() && now - active < HERE_MS && flow.getZoom() >= READABLE_ZOOM;
      const area = view();
      for (const a of at.current.unseen) {
        if (!reading || a.parent !== at.current.folder || !inView(a, area)) since.delete(a.id);
        else if (!since.has(a.id)) since.set(a.id, now);
      }
      see([...since].filter(([, from]) => now - from >= LOOK_MS).map(([id]) => id));
    }, 250);
    const events = ["pointermove", "pointerdown", "wheel", "keydown"] as const;
    for (const e of events) window.addEventListener(e, here, { capture: true, passive: true });
    return () => {
      window.clearInterval(watch);
      for (const e of events) window.removeEventListener(e, here, { capture: true });
    };
  }, [reads, flow, view, see]);

  const shown = on && !full && ticks.length > 0 && (all?.length ?? 0) >= MIN_CARDS;
  const strip = useMemo(() => (shown ? (
    <Nav ticks={ticks} width={width} times={news} marks={marks} unseen={unseen.length} current={current} canvas={root} go={jump} step={step} nextNew={nextNew} drawn={showView} />
  ) : null), [shown, ticks, width, news, marks, unseen.length, current, root, jump, step, nextNew, showView]);
  return {
    strip,
    marks: on ? marks : null,
    /** The user goes to see everything. */
    leave: useCallback(() => setCurrent(null), []),
    /** The user takes the canvas during a flight: it stays under their hand. */
    stop: useCallback(() => {
      if (Date.now() > landing.current) return;
      landing.current = 0;
      void flow.setViewport(flow.getViewport());
    }, [flow]),
  };
}
