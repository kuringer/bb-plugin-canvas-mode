// What the user does with arrows between cards: draws, selects, writes on them, deletes. Every change can be undone.
import { type RefObject, useCallback, useEffect, useMemo, useState } from "react";
import type { Link, Snapshot } from "../shared/model";
import type { Client } from "./host";
import { keyOf, type Shown, shownLinks } from "./linkPath";
import type { ArtifactNode } from "./nodes";
import type { usePlaces } from "./usePlaces";
import type { useUndo } from "./useUndo";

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
  unmark(): void;
  /** The comment mode or the full view: arrows are only a picture. */
  off: boolean;
  places: ReturnType<typeof usePlaces>;
  undo: ReturnType<typeof useUndo>;
  fail(what: string): (e: unknown) => false;
};

export function useLinks({ root, client, threadId, folder, snapshot, nodes, marked, unmark, off, places, undo, fail }: Options) {
  const { run } = places;
  const [at, setAt] = useState<{ key: string; editing: boolean } | null>(null);
  /** An arrow follows the pointer: a wheel moves the canvas, not a card. */
  const [pulling, setPulling] = useState(false);
  const here = nodes.map((n) => n.id).join();
  const list = useMemo(() => shownLinks(snapshot?.links ?? [], snapshot?.artifacts ?? [], new Set(here.split(","))), [snapshot, here]);
  const selected = off || marked ? undefined : list.find((l) => l.key === at?.key);
  useEffect(() => { if (marked || off) setAt(null); }, [marked, off]);

  const select = (key: string | null, editing = false) => {
    if (key !== null) unmark();
    setAt(key === null ? null : { key, editing });
  };
  const close = () => {
    // The field with the words had the focus: the next key belongs to the canvas.
    root.current?.focus({ preventScroll: true });
    setAt((old) => old && { ...old, editing: false });
  };
  const put = useCallback(({ from, to, label }: Pick<Link, "from" | "to" | "label">) => client.call("link", { threadId, from, to, label }), [client, threadId]);
  const drop = useCallback(({ from, to }: Pick<Link, "from" | "to">) => client.call("unlink", { threadId, from, to }), [client, threadId]);
  const change = (ends: readonly Pick<Link, "from" | "to">[], what: string, work: () => Promise<Snapshot>, back: () => Promise<Snapshot>) => {
    const done = run(work).then(() => true, fail(what));
    undo.push({ ids: ends.flatMap((l) => [l.from, l.to]), done, surface: folder, back: () => run(back) });
  };
  /** One after another, the last answer has them all. */
  const each = async (links: readonly Link[], work: (l: Link) => Promise<Snapshot>) => {
    let last: Snapshot | undefined;
    for (const l of links) last = await work(l);
    return last ?? client.call("canvas", { threadId });
  };

  const draw = (from: string, to: string) => {
    select(keyOf(from, to));
    if (snapshot?.links.some((l) => l.from === from && l.to === to)) return;
    const link = { from, to, label: "" };
    change([link], "The arrow was not drawn", () => put(link), () => drop(link));
  };
  const write = ({ links: [link] }: Shown, text: string) => {
    const label = text.replace(/\s+/g, " ").trim();
    if (!link || label === link.label) return;
    change([link], "The words were not saved", () => put({ ...link, label }), () => put(link));
  };
  const remove = ({ links }: Shown) => {
    setAt(null);
    root.current?.focus({ preventScroll: true });
    change(links, "The arrow was not deleted", () => each(links, drop), () => each(links, put));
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
  return { list, selected, editing: !!selected && !!at?.editing, select, close, draw, write, remove, press, pulling, setPulling };
}
export type LinkActions = ReturnType<typeof useLinks>;
