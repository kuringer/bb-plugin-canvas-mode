// What the user does with arrows between cards: draws, selects, writes on them, deletes. Every change can be undone.
import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Link, Snapshot } from "../shared/model";
import type { Client } from "./host";
import { keyOf, type Shown, shownLinks } from "./linkPath";
import type { ArtifactNode } from "./nodes";
import type { usePlaces } from "./usePlaces";
import type { useUndo } from "./useUndo";

type Ends = Pick<Link, "from" | "to">;
type Options = {
  root: RefObject<HTMLElement | null>;
  client: Client;
  threadId: string;
  /** The open folder, null = the canvas. */
  folder: string | null;
  snapshot: Snapshot | null;
  nodes: readonly ArtifactNode[];
  /** How many cards are marked: the keys belong to them, not to an arrow. */
  marked: number;
  mark(is: (n: ArtifactNode) => boolean): void;
  /** The comment mode or the full view: arrows are only a picture. */
  off: boolean;
  places: ReturnType<typeof usePlaces>;
  undo: ReturnType<typeof useUndo>;
  fail(what: string): (e: unknown) => false;
};

export function useLinks({ root, client, threadId, folder, snapshot, nodes, marked, mark, off, places, undo, fail }: Options) {
  const { run } = places;
  const [at, setAt] = useState<{ key: string; editing: boolean } | null>(null);
  /** An arrow follows the pointer: a wheel moves the canvas, not a card. */
  const [pulling, setPulling] = useState(false);
  const here = nodes.map((n) => n.id).join();
  const list = useMemo(() => shownLinks(snapshot?.links ?? [], snapshot?.artifacts ?? [], new Set(here.split(","))), [snapshot, here]);
  const selected = off || marked ? undefined : list.find((l) => l.key === at?.key);
  useEffect(() => { if (marked || off) setAt(null); }, [marked, off]);

  const select = (key: string | null, editing = false) => {
    if (key !== null) mark(() => false);
    setAt(key === null ? null : { key, editing });
  };
  /** After Enter and Escape the next key belongs to the canvas. A click elsewhere has already taken the keyboard there. */
  const close = (keys: boolean) => {
    if (keys) root.current?.focus({ preventScroll: true });
    setAt((old) => old && { ...old, editing: false });
  };
  /** What the user did with arrows and the snapshot does not show yet, null = deleted. */
  const ahead = useRef(new Map<string, { link: Ends & { label: string } | null }>());
  const saving = useRef(new Set<Promise<boolean>>());
  const track = useCallback((work: Promise<boolean>) => {
    saving.current.add(work);
    void work.catch(() => {}).then(() => saving.current.delete(work));
    return work;
  }, []);
  /** A message about an arrow waits for it, and for an undo, which starts its save only when its turn comes. False = one was not saved. */
  const flush = useCallback(async () => {
    const before = [...saving.current];
    await undo.settled();
    return !(await Promise.allSettled([...before, ...saving.current])).some((r) => r.status === "rejected" || !r.value);
  }, [undo]);
  const now = (l: Ends) => {
    const newer = ahead.current.get(keyOf(l.from, l.to));
    return newer ? newer.link : snapshot?.links.find((s) => s.from === l.from && s.to === l.to) ?? null;
  };
  const put = (links: readonly (Ends & { label: string })[]) => run(() => client.call("link", { threadId, links: links.map(({ from, to, label }) => ({ from, to, label })) }));
  const drop = (links: readonly Ends[]) => run(() => client.call("unlink", { threadId, links: links.map(({ from, to }) => ({ from, to })) }));
  const change = (ends: readonly Ends[], next: (Ends & { label: string }) | null, what: string, work: () => Promise<void>, back: () => Promise<void>) => {
    const mine = { link: next };
    for (const l of ends) ahead.current.set(keyOf(l.from, l.to), mine);
    const done = track(work().then(() => true, fail(what)).finally(() => {
      for (const l of ends) if (ahead.current.get(keyOf(l.from, l.to)) === mine) ahead.current.delete(keyOf(l.from, l.to));
    }));
    undo.push({ ids: ends.flatMap((l) => [l.from, l.to]), done, surface: folder, back: () => track(back().then(() => true)) });
  };

  const draw = (from: string, to: string) => {
    select(keyOf(from, to));
    const link = { from, to, label: "" };
    if (!now(link)) change([link], link, "The arrow was not drawn", () => put([link]), () => drop([link]));
  };
  const write = ({ links: [shown] }: Shown, text: string) => {
    const label = text.replace(/\s+/g, " ").trim();
    const link = shown && now(shown);
    if (!link || label === link.label) return;
    const next = { ...link, label };
    change([link], next, "The words were not saved", () => put([next]), () => put([link]));
  };
  const remove = (shown: Shown) => {
    setAt(null);
    root.current?.focus({ preventScroll: true });
    const links = shown.links.flatMap((l) => now(l) ?? []);
    if (links.length) change(links, null, "The arrow was not deleted", () => drop(links), () => put(links));
  };
  /** False = the key is not for an arrow. */
  const press = (e: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "target">) => {
    if (!selected || e.metaKey || e.ctrlKey || e.altKey) return false;
    if (e.key === "Escape") select(null);
    else if (e.key === "Delete" || e.key === "Backspace") remove(selected);
    else if (e.key === "Enter" && selected.links.length === 1 && !(e.target as HTMLElement).closest("button")) select(selected.key, true);
    else return false;
    return true;
  };
  /** A click on a dot that lies over another card, as it does far out, is a click on that card. */
  const pick = (id: string) => mark((n) => n.id === id);
  return { list, selected, editing: !!selected && !!at?.editing, select, pick, close, flush, draw, write, remove, press, pulling, setPulling };
}
export type LinkActions = ReturnType<typeof useLinks>;
