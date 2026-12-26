// What the user does with whole cards: trash, folders, names, order. Every action can be undone.
import { useReactFlow } from "@xyflow/react";
import { type Dispatch, type RefObject, type SetStateAction, useCallback, useRef } from "react";
import type { Snapshot, Trashed } from "../shared/model";
import { cardCount } from "./Folder";
import type { Client } from "./host";
import type { ArtifactNode } from "./nodes";
import { tidy } from "./tidy";
import type { usePlaces } from "./usePlaces";
import { refused, type useUndo } from "./useUndo";

type Point = { x: number; y: number };
type Options = {
  client: Client;
  threadId: string;
  folder: RefObject<string | null>;
  snapshot: RefObject<Snapshot | null>;
  setNodes: Dispatch<SetStateAction<ArtifactNode[]>>;
  /** Opens the name of a new folder. */
  setEditing(id: string | null): void;
  /** Shows a surface with these cards in view. */
  go(folder: string | null, focus?: string[]): void;
  say(text: string, action: string, run: () => void): void;
  fail(what: string): (e: unknown) => false;
  places: ReturnType<typeof usePlaces>;
  undo: ReturnType<typeof useUndo>;
  /** Notes with a text that may not be saved yet. */
  saveNotes(id: string): Promise<boolean>;
};

export function useOrganize({ client, threadId, folder, snapshot, setNodes, setEditing, go, say, fail, places, undo, saveNotes }: Options) {
  const flow = useReactFlow<ArtifactNode>();
  const { change, wasAt, arrange, run, remember, save } = places;
  const card = useCallback((id: string) => snapshot.current?.artifacts.find((a) => a.id === id), [snapshot]);
  const label = useCallback((ids: readonly string[]) => {
    const one = ids.length === 1 && ids[0] ? card(ids[0]) : undefined;
    return one ? (one.kind === "note" ? "note" : one.title) : cardCount(ids.length);
  }, [card]);

  const remove = useCallback((ids: readonly string[]) => {
    if (ids.length === 0) return;
    const notice = `In the trash: ${label(ids)}`;
    const done = change(ids, () => client.call("remove", { threadId, ids: [...ids] }), "Delete failed");
    undo.push({ ids, done, surface: folder.current, back: () => run(() => client.call("restore", { threadId, ids: [...ids] })) }, notice);
  }, [client, threadId, folder, change, run, label, undo]);

  const group = useCallback(async (ids: readonly string[], at?: Point) => {
    const before = wasAt(ids);
    const touched = [...ids];
    let made = "";
    const done = change(ids, async () => {
      const r = await client.call("group", { threadId, ids: [...ids], ...at });
      made = r.id;
      touched.push(made);
      return r.snapshot;
    }, "The folder was not made");
    undo.push({ ids: touched, done, surface: null, back: () => run(async () => {
      if (before.length) await client.call("arrange", { threadId, items: before });
      return client.call("ungroup", { threadId, id: made });
    }) }, ids.length ? `New folder with ${cardCount(ids.length)}` : undefined);
    if (!(await done)) return;
    if (folder.current !== null) go(null, [made]);
    setNodes((prev) => prev.map((n) => ({ ...n, selected: n.id === made })));
    setEditing(made);
  }, [client, threadId, folder, change, wasAt, run, undo, go, setEditing, setNodes]);

  const ungroup = useCallback((id: string) => {
    const ids = (snapshot.current?.artifacts ?? []).filter((a) => a.parent === id).map((a) => a.id);
    const before = wasAt(ids);
    const done = change([id], () => client.call("ungroup", { threadId, id }), "The folder was not taken apart");
    // Only the folder: without a card deleted for good the others still go back.
    undo.push({ ids: [id], done, surface: null, back: () => run(() => client.call("regroup", { threadId, id, items: before })) }, `Taken apart: ${label([id])}`);
  }, [client, threadId, snapshot, change, wasAt, run, label, undo]);

  const rename = useCallback((id: string, title: string) => {
    const set = (name: string) => client.call("rename", { threadId, id, title: name });
    let was = title;
    const done = run(async () => {
      // The editor may still show the name from before an earlier rename.
      was = card(id)?.title ?? title;
      return was === title ? null : set(title);
    }).then(() => was !== title, fail("The folder was not renamed"));
    undo.push({ ids: [id], done, surface: null, back: () => run(() => set(was)) });
  }, [client, threadId, card, run, fail, undo]);

  const moveTo = useCallback((ids: readonly string[], parent: string | null) => {
    arrange(ids.map((id) => ({ id, parent })), parent === null ? `Out on the canvas: ${label(ids)}` : `In ${card(parent)?.title ?? "the folder"}: ${label(ids)}`);
  }, [arrange, label, card]);

  const tidyUp = useCallback((ids: readonly string[]) => {
    const cards = flow.getNodes().filter((n) => ids.includes(n.id)).map((n) => ({ ...n.data.artifact, ...n.position, w: n.width ?? n.data.artifact.w, h: n.height ?? n.data.artifact.h }));
    const to = new Map(tidy(cards).map((p) => [p.id, { x: p.x, y: p.y }]));
    remember(ids);
    setNodes((prev) => prev.map((n) => ({ ...n, position: to.get(n.id) ?? n.position })));
    save([...to].map(([id, at]) => ({ id, ...at })), "Tidied up");
  }, [flow, remember, setNodes, save]);

  const putBack = useCallback(async ({ artifact }: Trashed, at?: Point) => {
    const { id } = artifact;
    // A folder lies only on the canvas.
    const here = at && (artifact.kind !== "folder" || folder.current === null) ? { id, parent: folder.current, x: at.x - artifact.w / 2, y: at.y - 20 } : null;
    const done = run(async () => {
      const s = await client.call("restore", { threadId, ids: [id] });
      return here ? client.call("arrange", { threadId, items: [here] }) : s;
    }).then(() => true, fail("It was not put back"));
    undo.push({ ids: [id], done, surface: folder.current, back: () => run(() => client.call("remove", { threadId, ids: [id] })) });
    const ok = await done;
    const now = ok && !here && card(id);
    if (now) say(`Put back: ${label([id])}`, "Show", () => go(now.parent, [id]));
    return ok;
  }, [client, threadId, folder, run, fail, undo, card, label, say, go]);

  const empty = useCallback(async (ids: string[]) => {
    await run(async () => {
      const gone = await client.call("purge", { threadId, ids });
      undo.forget(gone.ids);
      return gone.snapshot;
    }).catch(fail("The trash was not emptied"));
  }, [client, threadId, run, undo, fail]);

  /** Version `to` takes the place of `from`, unless someone changed the card meanwhile. */
  const swap = useCallback((id: string, from: number, to: number) => run(async () => {
    const now = card(id);
    // A saved number is sealed, so undo is safe even after a swap away and back to it.
    if (now?.n !== from) throw Object.assign(new Error("the card changed meanwhile"), { code: "conflict" });
    return client.call("revert", { threadId, id, n: to, rev: now.rev });
  }), [client, threadId, card, run]);
  const swapping = useRef(false);
  const revert = useCallback(async function putBack(id: string, n: number) {
    if (swapping.current) return;
    swapping.current = true;
    const failed = fail(`Version ${n} was not put back`);
    const refresh = () => run(() => client.call("canvas", { threadId }));
    try {
      if (card(id)?.kind === "note") {
        // What the user has just written is the version that steps back.
        if (!await saveNotes(id)) throw new Error("the note was not saved");
        await refresh();
      }
      const was = card(id)?.n;
      if (was === undefined || was === n) return;
      const swapped = swap(id, was, n);
      undo.push({ ids: [id], done: swapped.then(() => true, () => false), surface: folder.current, version: true, late: true, back: () => swap(id, n, was) }, `Version ${n} is on the canvas. Version ${was} stays in the list.`);
      await swapped;
    } catch (e) {
      if (!refused(e)) return void failed(e);
      // The banner would go away with the fresh canvas.
      await refresh().catch(failed);
      say(`The card changed meanwhile. Version ${n} was not put back.`, "Try again", () => void putBack(id, n));
    } finally {
      swapping.current = false;
    }
  }, [client, threadId, folder, card, run, swap, undo, saveNotes, fail, say]);

  return { revert, remove, group, ungroup, rename, moveTo, tidyUp, putBack, empty };
}
