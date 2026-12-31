// Versions of the card in the full view: the panel, the version the user looks at and its content. Looking changes nothing.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Artifact, Version } from "../shared/model";
import type { Client } from "./host";
import { afterPaint } from "./motion";

type Options = {
  client: Client;
  threadId: string;
  /** The card in the full view. */
  card: Artifact | undefined;
  commenting: boolean;
  saveNotes(id: string): Promise<boolean>;
  fail(what: string): (e: unknown) => false;
};
const EMPTY: readonly Version[] = [];

/** Until a page or video has drawn, the previous one is both visible and the subject of a message. */
function useLayers(target: Artifact | undefined, hold: boolean) {
  const [front, setFront] = useState<Artifact>();
  const next = hold && target && front?.id === target.id && front.n !== target.n ? target : undefined;
  const latest = useRef(next);
  latest.current = next;
  useEffect(() => { if (!next) setFront(hold ? target : undefined); }, [next, hold, target]);
  return {
    shown: next ? front : target,
    next: next && { artifact: next, loaded: () => afterPaint(() => {
      if (latest.current?.id === next.id && latest.current.n === next.n) setFront(latest.current);
    }) },
  };
}

export function useVersions({ client, threadId, card, fail, saveNotes, commenting }: Options) {
  const id = card?.id;
  const choice = useRef(0);
  /** The choice that waits for the save of a note. Any newer one cancels it. */
  const waiting = useRef(-1);
  const [open, setOpen] = useState(false);
  const [pair, setPair] = useState(false);
  const [look, setLook] = useState<{ id: string; n: number } | null>(null);
  const [list, setList] = useState<{ id: string; items: readonly Version[] } | null>(null);
  /** The last content that came. It stays on the screen while the next one loads. */
  const [got, setGot] = useState<{ id: string; n: number; content: string } | null>(null);
  /** Only saved versions are cached: their numbers are sealed, even after a swap. */
  const contents = useRef(new Map<string, Promise<string>>());
  /** The selection in the panel, possibly still loading. */
  const n = look && look.id === id && look.n !== card?.n ? look.n : null;
  const items = list && list.id === id ? list.items : EMPTY;

  const load = useCallback((of: string, version: number) => {
    const key = `${of}:${version}`;
    const known = contents.current.get(key);
    if (known) return known;
    const asked = client.call("version", { threadId, id: of, n: version }).then((r) => r.content);
    contents.current.set(key, asked);
    asked.catch(() => contents.current.delete(key));
    return asked;
  }, [client, threadId]);

  useEffect(() => {
    if (!id) return setOpen(false);
    const old = contents.current;
    return () => { choice.current++; old.clear(); setPair(false); };
  }, [id]);
  // Put back, by anyone: the user looks at the canvas again, and the next change of the agent must not bring the old one.
  useEffect(() => { if (look && n === null) setLook(null); }, [look, n]);
  // Every snapshot has a new card object: the list is read again also after an error.
  useEffect(() => {
    if (!open || !card?.kept) return;
    const { id } = card;
    let last = true;
    client.call("versions", { threadId, id }).then((items) => {
      if (!last) return;
      setList({ id, items });
      // The oldest ones make room for the new.
      setLook((l) => (l?.id === id && !items.some((v) => v.n === l.n) ? null : l));
    }, (e) => { if (last) fail("The versions did not load")(e); });
    return () => { last = false; };
  }, [client, threadId, card, open, fail]);
  useEffect(() => {
    if (!id || n === null) return setGot(null);
    let last = true;
    load(id, n).then((content) => { if (last) setGot({ id, n, content }); }, (e) => {
      if (!last) return;
      setLook(null);
      fail(`Version ${n} did not open`)(e);
    });
    return () => { last = false; };
  }, [id, n, load, fail]);

  const now = card?.n;
  /** The number `by` rows under the one the user looks at. */
  const beside = (by: number) => items[items.findIndex((v) => v.n === (n ?? now)) + by]?.n;
  const above = beside(-1), under = beside(1);
  useEffect(() => {
    // Only the content: the next step then waits just for its page to draw.
    for (const next of [above, under]) if (id && next !== undefined && next !== now) load(id, next).catch(() => {});
  }, [id, now, above, under, load]);

  const leave = useCallback(() => {
    choice.current++;
    setLook(null);
    setPair(false);
  }, []);
  const panel = open && !!card?.kept;
  const target = useMemo(() => (card && n !== null && got?.id === card.id ? { ...card, n: got.n, content: got.content } : card), [card, n, got]);
  // At most two pages are alive. Comments measure the only content there is.
  const { shown, next } = useLayers(target, panel && !(pair && n !== null) && !commenting && (card.kind === "page" || card.kind === "video"));
  return {
    panel,
    items,
    n,
    old: shown?.n !== now ? shown : undefined,
    next,
    pair,
    beside,
    leave,
    show: useCallback(() => setOpen(true), []),
    /** What the user looks at, and the way back to it once the card is in the full view again. */
    at: { panel, n, pair },
    restore: useCallback((of: string, at: { panel: boolean; n: number | null; pair: boolean }) => {
      setOpen(at.panel);
      setLook(at.n === null ? null : { id: of, n: at.n });
      setPair(at.pair);
    }, []),
    toggle: () => {
      setOpen(!open);
      leave();
    },
    choose: async (version: number, compare = pair) => {
      if (!id) return;
      const request = ++choice.current;
      // Not by its number: the save of a note may put a new one there.
      if (version === now) return setLook(null);
      if (card.kind === "note") {
        waiting.current = request;
        const ok = await saveNotes(id);
        if (request !== choice.current) return;
        waiting.current = -1;
        if (!ok) return void fail(`Version ${version} did not open`)(new Error("the note was not saved"));
      }
      setLook({ id, n: version });
      setPair(compare);
    },
    /** One step of Escape, false = the user already looks at the canvas alone. */
    back: () => {
      if (waiting.current === choice.current) return !!++choice.current;
      if (n === null) return false;
      if (pair) setPair(false);
      else setLook(null);
      return true;
    },
  };
}
