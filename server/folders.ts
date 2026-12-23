// Folders and the trash. A folder is an artifact without content; `parent` of a card says which surface it lies on.
// All writes run inside the store's versioned transaction.
import { type Actor, type Artifact, defaultSize, overlaps, placeFree, type Trashed } from "../shared/model";
import { CanvasError, type Db, type NewArtifact, type Row, toArtifact } from "./store";

type Deps = {
  db: Db;
  live(threadId: string): Artifact[];
  row(threadId: string, id: string): Row;
  alive(threadId: string, id: string): Row;
  /** Refuses anything that is not a folder on the canvas. */
  folder(threadId: string, id: string): string;
  surface(threadId: string, parent: string | null): Artifact[];
  insert(threadId: string, a: NewArtifact, by: Actor, userSeq: number): Artifact;
  setTitle(id: string, title: string): void;
  change<T>(threadId: string, work: (version: number) => T): T;
  forgetComments(id: string): void;
  now(): number;
};
export type Put = { id: string; parent: string | null; x?: number; y?: number };

export function foldersOf({ db, live, row, alive, folder, surface, insert, setTitle, change, forgetComments, now }: Deps) {
  /**
   * Without `at`: on the canvas the place the card had there, when it is still free, otherwise the first free one.
   * `mates` move together: a note that lay on a card lies on it again.
   */
  function put(threadId: string, r: Row, parent: string | null, at?: { x: number; y: number; by: Actor }, mates: readonly string[] = []) {
    if (parent !== null && r.kind === "folder") throw new CanvasError("A folder cannot lie in another folder.");
    const same = r.parent === parent;
    const others = surface(threadId, parent).filter((a) => a.id !== r.id);
    const home = parent === null && r.home_x !== null && r.home_y !== null ? { x: r.home_x, y: r.home_y } : null;
    const free = () => (home && !others.some((o) => !mates.includes(o.id) && overlaps({ ...home, w: r.w, h: r.h }, o)) ? home : placeFree(others, r));
    const to = at ?? (same ? { x: r.x, y: r.y } : free());
    const from = r.parent === null && !same ? { x: r.x, y: r.y } : { x: r.home_x, y: r.home_y };
    db.prepare("UPDATE artifacts SET parent = ?, x = ?, y = ?, home_x = ?, home_y = ?, placed_by = ? WHERE id = ?").run(parent, Math.round(to.x), Math.round(to.y), from.x, from.y, at?.by ?? r.placed_by, r.id);
  }
  const inside = (id: string) => db.prepare("SELECT * FROM artifacts WHERE parent = ? AND deleted_at IS NULL ORDER BY created_at, rowid").all(id) as Row[];
  /** An empty folder is nothing to look for in the trash; Undo still brings it back. */
  function trash(threadId: string): Trashed[] {
    const gone = db.prepare("SELECT * FROM artifacts WHERE thread_id = ? AND deleted_at IS NOT NULL ORDER BY deleted_at DESC, rowid DESC").all(threadId) as Row[];
    return gone
      .map((r) => ({ artifact: toArtifact(r), count: r.kind === "folder" ? inside(r.id).length : 0, from: r.parent === null ? null : live(threadId).find((a) => a.id === r.parent)?.title ?? null }))
      .filter((t) => t.artifact.kind !== "folder" || t.count > 0);
  }

  return {
    put, trash,
    trashed: (threadId: string) => (db.prepare(`SELECT count(*) AS n FROM artifacts a WHERE thread_id = ? AND deleted_at IS NOT NULL
      AND (kind != 'folder' OR EXISTS (SELECT 1 FROM artifacts c WHERE c.parent = a.id AND c.deleted_at IS NULL))`).get(threadId) as { n: number }).n,
    arrange(threadId: string, items: readonly Put[], by: Actor) {
      change(threadId, () => {
        for (const { id, parent, x, y } of items) {
          if (parent !== null) folder(threadId, parent);
          const r = alive(threadId, id);
          put(threadId, r, parent, x === undefined && y === undefined ? undefined : { x: x ?? r.x, y: y ?? r.y, by }, items.map((i) => i.id));
        }
      });
    },
    /** The new folder takes the place of the cards, or the closest free one. */
    group: (threadId: string, ids: readonly string[], by: Actor, at?: { x: number; y: number }): string =>
      change(threadId, () => {
        const cards = ids.map((id) => alive(threadId, id));
        if (cards.some((c) => c.kind === "folder")) throw new CanvasError("A folder cannot lie in another folder.");
        const onCanvas = cards.filter((c) => c.parent === null);
        const size = defaultSize("folder", "");
        const left = Math.min(...onCanvas.map((c) => c.x));
        const wish = at ?? (onCanvas.length ? { x: left + Math.max(0, (Math.max(...onCanvas.map((c) => c.x + c.w)) - left - size.w) / 2), y: Math.min(...onCanvas.map((c) => c.y)) } : undefined);
        const taken = surface(threadId, null).filter((a) => !ids.includes(a.id));
        const spot = wish && !taken.some((o) => overlaps({ ...wish, ...size }, o)) ? wish : placeFree(taken, size);
        const made = insert(threadId, { kind: "folder", title: "New folder", content: "", ...spot }, by, 0);
        for (const c of cards) put(threadId, c, made.id);
        return made.id;
      }),
    ungroup(threadId: string, id: string) {
      change(threadId, () => {
        folder(threadId, id);
        const cards = inside(id);
        // First, so it does not stand in their way. Not told to the agent as a deletion: nothing the user made is gone.
        db.prepare("UPDATE artifacts SET deleted_at = ? WHERE id = ?").run(now(), id);
        for (const c of cards) put(threadId, c, null, undefined, cards.map((m) => m.id));
      });
    },
    rename(threadId: string, id: string, title: string) {
      change(threadId, () => setTitle(folder(threadId, id), title));
    },
    /** Deletes for good; only what is in the trash, a folder with everything in it. Returns it for the files. */
    purge: (threadId: string, ids: readonly string[]): Artifact[] =>
      change(threadId, () => {
        const out = new Map<string, Row>();
        for (const id of ids) {
          const r = row(threadId, id);
          if (r.deleted_at === null) continue;
          out.set(id, r);
          if (r.kind === "folder") for (const c of db.prepare("SELECT * FROM artifacts WHERE parent = ?").all(id) as Row[]) out.set(c.id, c);
        }
        for (const id of out.keys()) {
          forgetComments(id);
          db.prepare("DELETE FROM artifacts WHERE id = ?").run(id);
        }
        return [...out.values()].map(toArtifact);
      }),
  };
}
