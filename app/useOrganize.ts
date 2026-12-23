// What the user does with whole cards: trash, folders, names, order. Every action can be undone.
import { useReactFlow } from "@xyflow/react";
import { type Dispatch, type RefObject, type SetStateAction, useCallback } from "react";
import type { Snapshot, Trashed } from "../shared/model";
import { cardCount } from "./Folder";
import type { Client } from "./host";
import type { ArtifactNode } from "./nodes";
import { tidy } from "./tidy";
import type { usePlaces } from "./usePlaces";
import type { useUndo } from "./useUndo";

type Point = { x: number; y: number };
type Options = {
  client: Client;
  threadId: string;
  folder: RefObject<string | null>;
  last: RefObject<Snapshot | null>;
  apply: RefObject<(s: Snapshot) => void>;
  setNodes: Dispatch<SetStateAction<ArtifactNode[]>>;
  /** Opens the name of a new folder. */
  setOpen(id: string | null): void;
  /** Shows a surface with these cards in view. */
  go(folder: string | null, focus?: string[]): void;
  say(text: string, action: string, run: () => void): void;
  fail(what: string): (e: unknown) => void;
  places: ReturnType<typeof usePlaces>;
  undo: ReturnType<typeof useUndo>;
};

export function useOrganize({ client, threadId, folder, last, apply, setNodes, setOpen, go, say, fail, places, undo }: Options) {
  const flow = useReactFlow<ArtifactNode>();
  const { change, wasAt, arrange, inOrder, remember, save } = places;
  const card = useCallback((id: string) => last.current?.artifacts.find((a) => a.id === id), [last]);
  const label = useCallback((ids: readonly string[]) => {
    const one = ids.length === 1 && ids[0] ? card(ids[0]) : undefined;
    return one ? (one.kind === "note" ? "note" : one.title) : cardCount(ids.length);
  }, [card]);

  const remove = useCallback((ids: readonly string[]) => {
    if (ids.length === 0) return;
    const notice = `In the trash: ${label(ids)}`;
    const done = change(ids, () => client.call("remove", { threadId, ids: [...ids] }), "Delete failed");
    undo.push({ ids, done, surface: folder.current, back: async () => apply.current(await inOrder(() => client.call("restore", { threadId, ids: [...ids] }))) }, notice);
  }, [client, threadId, folder, apply, change, inOrder, label, undo]);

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
    undo.push({ ids: touched, done, surface: null, back: async () => apply.current(await inOrder(async () => {
      if (before.length) await client.call("arrange", { threadId, items: before });
      return client.call("ungroup", { threadId, id: made });
    })) }, ids.length ? `New folder with ${cardCount(ids.length)}` : undefined);
    if (!(await done)) return;
    if (folder.current !== null) go(null, [made]);
    setNodes((prev) => prev.map((n) => ({ ...n, selected: n.id === made })));
    setOpen(made);
  }, [client, threadId, folder, apply, change, wasAt, inOrder, undo, go, setOpen, setNodes]);

  const ungroup = useCallback((id: string) => {
    const ids = (last.current?.artifacts ?? []).filter((a) => a.parent === id).map((a) => a.id);
    const before = wasAt(ids);
    const done = change([id], () => client.call("ungroup", { threadId, id }), "The folder was not taken apart");
    undo.push({ ids: [id, ...ids], done, surface: null, back: async () => apply.current(await inOrder(async () => {
      const s = await client.call("restore", { threadId, ids: [id] });
      return before.length ? client.call("arrange", { threadId, items: before }) : s;
    })) }, `Taken apart: ${label([id])}`);
  }, [client, threadId, last, apply, change, wasAt, inOrder, label, undo]);

  const rename = useCallback((id: string, title: string) => {
    const was = card(id)?.title;
    if (was === undefined) return;
    const set = async (name: string) => apply.current(await inOrder(() => client.call("rename", { threadId, id, title: name })));
    const done = set(title).then(() => true, (e) => {
      fail("The folder was not renamed")(e);
      return false;
    });
    undo.push({ ids: [id], done, surface: null, back: () => set(was) });
  }, [client, threadId, card, apply, inOrder, fail, undo]);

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
    const done = inOrder(async () => {
      const s = await client.call("restore", { threadId, ids: [id] });
      return here ? client.call("arrange", { threadId, items: [here] }) : s;
    }).then((s) => {
      apply.current(s);
      return true;
    }, (e) => {
      fail("It was not put back")(e);
      return false;
    });
    undo.push({ ids: [id], done, surface: folder.current, back: async () => apply.current(await inOrder(() => client.call("remove", { threadId, ids: [id] }))) });
    if (!(await done) || here) return;
    const now = card(id);
    if (now) say(`Put back: ${label([id])}`, "Show", () => go(now.parent, [id]));
  }, [client, threadId, folder, apply, inOrder, fail, undo, card, label, say, go]);

  const empty = useCallback(async (ids: string[]) => {
    try {
      const gone = await inOrder(() => client.call("purge", { threadId, ids }));
      undo.forget(gone.ids);
      apply.current(gone.snapshot);
    } catch (e) {
      fail("The trash was not emptied")(e);
    }
  }, [client, threadId, apply, inOrder, undo, fail]);

  return { remove, group, ungroup, rename, moveTo, tidyUp, putBack, empty };
}
