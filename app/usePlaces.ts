// Places of the cards: what the user holds, what went to another surface and the queue of saves behind them.
import { useReactFlow } from "@xyflow/react";
import { type Dispatch, type RefObject, type SetStateAction, useCallback, useRef } from "react";
import type { Box, Snapshot } from "../shared/model";
import type { Client } from "./host";
import { type ArtifactNode, mergeNodes } from "./nodes";
import type { useUndo } from "./useUndo";

type Moved = { id: string } & Partial<Box>;
type Options = {
  root: RefObject<HTMLElement | null>;
  client: Client;
  threadId: string;
  /** The open folder, null = the canvas. */
  folder: RefObject<string | null>;
  snapshot: RefObject<Snapshot | null>;
  setNodes: Dispatch<SetStateAction<ArtifactNode[]>>;
  apply: RefObject<(s: Snapshot) => void>;
  fail(what: string): (e: unknown) => false;
  undo: ReturnType<typeof useUndo>;
};

export function usePlaces({ root, client, threadId, folder, snapshot, setNodes, apply, fail, undo }: Options) {
  const flow = useReactFlow<ArtifactNode>();
  /** Cards the user drags or resizes, or whose new place no snapshot contains yet: `at` = the version that does. */
  const held = useRef(new Map<string, { hold: number; at: number }>());
  /** Cards that left this surface; the snapshot of version `at` knows it. */
  const away = useRef(new Map<string, { hold: number; at: number }>());
  const carried = useRef<ReadonlySet<string>>(new Set());
  const holds = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  /** Where the cards of the current gesture were before it. */
  const starts = useRef(new Map<string, Box>());

  /** Lets go of the cards whose place the last snapshot contains and draws it. */
  const settle = useCallback(() => {
    const now = snapshot.current;
    if (!now) return;
    for (const map of [held.current, away.current]) for (const [id, { at }] of map) if (at <= now.version) map.delete(id);
    const keep = new Set(held.current.keys());
    const surface = { folder: folder.current, carried: carried.current, away: new Set(away.current.keys()) };
    setNodes((prev) => mergeNodes(prev, now, keep, surface));
  }, [setNodes, snapshot, folder]);
  /** Every hold is its own: the confirmation of an older move must not let go of a card the user moves again. */
  const mark = useCallback((map: typeof held.current, ids: readonly string[]) => {
    const mine = ++holds.current;
    for (const id of ids) map.set(id, { hold: mine, at: Number.POSITIVE_INFINITY });
    /** The server has the place since version `at`; 0 = it refused, the snapshot is right. */
    return (at: number) => {
      for (const id of ids) if (map.get(id)?.hold === mine) map.set(id, { hold: mine, at });
      settle();
    };
  }, [settle]);
  const hold = useCallback((ids: readonly string[]) => mark(held.current, ids), [mark]);
  /** Takes the cards off the screen at once. */
  const hide = useCallback((ids: readonly string[]) => {
    for (const id of ids) held.current.delete(id);
    const release = mark(away.current, ids);
    setNodes((prev) => prev.filter((n) => !ids.includes(n.id)));
    // The card, its menu or its button had the focus: without it the next key (undo) would miss the canvas.
    const from = document.activeElement;
    if (root.current?.contains(from) && !from?.closest(".p-dock")) root.current.focus({ preventScroll: true });
    return release;
  }, [mark, setNodes, root]);

  const remember = useCallback((ids: readonly string[]) => {
    for (const id of ids) {
      const n = flow.getNode(id);
      if (n && !starts.current.has(id)) starts.current.set(id, { x: n.position.x, y: n.position.y, w: n.width ?? 0, h: n.height ?? 0 });
    }
  }, [flow]);
  const ending = useRef<(() => void) | null>(null);
  /**
   * React Flow drops a drag without its stop event when the agent deletes the grabbed card. The other cards must not
   * stay held then. After a normal end the save already holds them under its own number and this does nothing.
   */
  const gesture = useCallback((ids: readonly string[]) => {
    starts.current.clear();
    remember(ids);
    const release = hold(ids);
    const end = () => {
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      ending.current = null;
      window.setTimeout(() => {
        starts.current.clear();
        release(0);
      });
    };
    ending.current = end;
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }, [hold, remember]);

  /** One after another: an older place that arrives later would win. */
  const inOrder = useCallback(<T,>(work: () => Promise<T>): Promise<T> => {
    const next = queue.current.then(work);
    queue.current = next.catch(() => {});
    return next;
  }, []);
  /** In the queue, then draws the snapshot it answers with. */
  const run = useCallback((work: () => Promise<Snapshot | null>) => inOrder(async () => {
    const next = await work();
    if (next) apply.current(next);
  }), [apply, inOrder]);
  const send = useCallback((moved: readonly Moved[]) => {
    const release = hold(moved.map((m) => m.id));
    return inOrder(() => client.call("layout", { threadId, items: [...moved] })).then((r) => release(r.version), (e) => {
      release(0);
      throw e;
    });
  }, [client, threadId, hold, inOrder]);
  /** Saves places on the same surface. The undo returns only what this move changed. */
  const save = useCallback((moved: readonly Moved[], notice?: string) => {
    const before = moved.flatMap((m) => {
      const was = starts.current.get(m.id);
      const keys = (["x", "y", "w", "h"] as const).filter((k) => m[k] !== undefined && was && m[k] !== was[k]);
      return was && keys.length ? [{ id: m.id, ...Object.fromEntries(keys.map((k) => [k, was[k]])) }] : [];
    });
    starts.current.clear();
    // Through a folder and back: the cards belong to this surface again.
    carried.current = new Set();
    const done = send(moved).then(() => true, fail("The layout was not saved"));
    if (before.length === 0) return;
    undo.push({
      ids: before.map((b) => b.id), done, surface: folder.current,
      back: async () => {
        await send(before);
        // The cards are held at the new place until a snapshot comes; this one is asked for, so the undo is seen at once.
        apply.current(await client.call("canvas", { threadId }));
      },
    }, notice);
  }, [send, fail, undo, folder, apply, client, threadId]);

  /** What to send to `arrange` to have the cards where they are now, or were before the current gesture. */
  const wasAt = useCallback((ids: readonly string[]) => (snapshot.current?.artifacts ?? []).filter((a) => ids.includes(a.id)).map((a) => {
    // A move the snapshot does not know yet is on the screen.
    const from = starts.current.get(a.id) ?? (a.parent === folder.current ? flow.getNode(a.id)?.position : undefined) ?? a;
    return { id: a.id, parent: a.parent, x: from.x, y: from.y };
  }), [snapshot, folder, flow]);
  /** Runs a change that answers with a snapshot. `seen` = the cards stay on the screen where the user dropped them. */
  const change = useCallback(async (ids: readonly string[], work: () => Promise<Snapshot>, what: string, seen = false) => {
    const release = seen ? hold(ids) : hide(ids);
    const mine = carried.current;
    let version = 0;
    try {
      const next = await inOrder(work);
      apply.current(next);
      version = next.version;
      return true;
    } catch (e) {
      return fail(what)(e);
    } finally {
      // A later drag may already have crossed to another surface.
      if (carried.current === mine) carried.current = new Set();
      release(version);
    }
  }, [hold, hide, inOrder, apply, fail]);
  /** Puts cards on another surface: at the given places, or without them where the server finds room. */
  const arrange = useCallback((items: readonly { id: string; parent: string | null; x?: number; y?: number }[], notice: string) => {
    const ids = items.map((i) => i.id);
    const before = wasAt(ids);
    const surface = before[0]?.parent ?? null;
    const here = items.every((i) => i.parent === folder.current && i.x !== undefined);
    const done = change(ids, () => client.call("arrange", { threadId, items: [...items] }), "The cards were not moved", here);
    // Without one of the folders there is no way back.
    const folders = [...items, ...before].flatMap((i) => i.parent ?? []);
    undo.push({ ids: [...ids, ...folders], done, surface, back: () => run(() => client.call("arrange", { threadId, items: before })) }, notice);
  }, [wasAt, change, client, threadId, undo, run, folder]);

  /** The user gave up the drag: everything returns to the last snapshot. */
  const drop = useCallback(() => {
    carried.current = new Set();
    ending.current?.();
  }, []);
  return { carried, settle, hold, gesture, remember, save, arrange, change, wasAt, run, drop };
}
