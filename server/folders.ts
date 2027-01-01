// Folders and the trash. A folder is an artifact without content; `parent` of a card says which surface it lies on.
// All writes run inside the store's versioned transaction.
import { type Actor, type Artifact, type Box, defaultSize, overlaps, placeFree, type Trashed } from "../shared/model";
import { CanvasError, type CardName, type Db, type Footprint, type NewArtifact, type Row, toArtifact } from "./db";
import type { File } from "./versions";

type Deps = {
  db: Db;
  /** The id of the canvas of a thread. */
  home(threadId: string): string;
  /** All threads on the canvas of this one. */
  together(threadId: string): string[];
  row(threadId: string, id: string): Row;
  liveRow(threadId: string, id: string): Row;
  /** Refuses anything that is not a folder on the canvas. */
  folder(threadId: string, id: string): string;
  surface(threadId: string, parent: string | null): Footprint[];
  insert(threadId: string, a: NewArtifact, by: Actor, userSeq: number): Artifact;
  setTitle(id: string, title: string): void;
  change<T>(threadId: string, work: (version: number) => T): T;
  /** Comments, arrows and versions of a card deleted for good. */
  forgetCard(r: Row): File[];
};

export function foldersOf({ db, home, together, row, liveRow, folder, surface, insert, setTitle, change, forgetCard }: Deps) {
  /**
   * Without `at`: on the canvas the place the card had there, when it is still free, otherwise the first free one.
   * Only cards back at their own homes may overlap as before, never a fallback or an enlarged footprint.
   */
  function put(threadId: string, r: Row, parent: string | null, at?: { x: number; y: number; by: Actor }, returned?: Set<string>, size: Pick<Box, "w" | "h"> = r) {
    if (parent !== null && r.kind === "folder") throw new CanvasError("A folder cannot lie in another folder.");
    const same = r.parent === parent;
    returned?.delete(r.id);
    const free = () => {
      const others = surface(threadId, parent);
      if (parent === null && r.home_x !== null && r.home_y !== null) {
        const home = { x: r.home_x, y: r.home_y, w: size.w, h: size.h };
        const grew = size.w > r.w || size.h > r.h;
        if (!others.some((o) => (grew || !returned?.has(o.id)) && overlaps(home, o))) {
          if (!grew) returned?.add(r.id);
          return home;
        }
      }
      return placeFree(others, size);
    };
    const to = at ?? (same ? r : free());
    const from = r.parent === null && !same ? { x: r.x, y: r.y } : { x: r.home_x, y: r.home_y };
    db.prepare("UPDATE artifacts SET parent = ?, x = ?, y = ?, w = ?, h = ?, home_x = ?, home_y = ?, placed_by = ? WHERE id = ?")
      .run(parent, Math.round(to.x), Math.round(to.y), size.w, size.h, from.x, from.y, at?.by ?? r.placed_by, r.id);
  }
  const inside = (id: string) => db.prepare("SELECT * FROM artifacts WHERE parent = ? AND deleted_at IS NULL ORDER BY created_at, rowid").all(id) as Row[];
  /** An empty folder is nothing to look for in the trash; Undo still brings it back. */
  function trash(threadId: string): Trashed[] {
    const gone = db.prepare(`SELECT a.*, f.title AS folder_title,
      (SELECT count(*) FROM artifacts c WHERE c.parent = a.id AND c.deleted_at IS NULL) AS children
      FROM artifacts a LEFT JOIN artifacts f ON f.id = a.parent AND f.thread_id = a.thread_id AND f.deleted_at IS NULL
      WHERE a.thread_id = ? AND a.deleted_at IS NOT NULL ORDER BY a.deleted_at DESC, a.rowid DESC`)
      .all(home(threadId)) as (Row & { folder_title: string | null; children: number })[];
    return gone.filter((r) => r.kind !== "folder" || r.children > 0)
      .map((r) => ({ artifact: toArtifact(r), count: r.children, from: r.folder_title }));
  }

  /** Up to this version every agent on the canvas knows what the user did. */
  const toldAll = (threadId: string) => {
    const threads = together(threadId);
    return (db.prepare(`SELECT min(sent_version) AS v FROM canvases WHERE thread_id IN (${threads.map(() => "?")})`).get(...threads) as { v: number }).v;
  };

  return {
    put, trash,
    /** An agent got a message: deletions all agents know of are not needed any more. */
    told: (threadId: string) => void db.prepare("DELETE FROM pending_deletions WHERE thread_id = ? AND user_seq <= ?").run(home(threadId), toldAll(threadId)),
    deleted: (threadId: string, sent: number) => db.prepare(`
      SELECT id, title, kind, rev, user_seq FROM artifacts WHERE thread_id = ? AND user_seq > ? AND deleted_by = 'user'
      UNION ALL SELECT id, title, kind, rev, user_seq FROM pending_deletions WHERE thread_id = ? AND user_seq > ? ORDER BY user_seq`)
      .all(home(threadId), sent, home(threadId), sent) as CardName[],
    trashed: (threadId: string) => (db.prepare(`SELECT count(*) AS n FROM artifacts a WHERE thread_id = ? AND deleted_at IS NOT NULL
      AND (kind != 'folder' OR EXISTS (SELECT 1 FROM artifacts c WHERE c.parent = a.id AND c.deleted_at IS NULL))`).get(home(threadId)) as { n: number }).n,
    /** The new folder takes the place of the cards, or the closest free one. */
    group: (threadId: string, ids: readonly string[], by: Actor, at?: { x: number; y: number }): string =>
      change(threadId, () => {
        const cards = ids.map((id) => liveRow(threadId, id));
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
        db.prepare("UPDATE artifacts SET deleted_at = ? WHERE id = ?").run(Date.now(), id);
        const returned = new Set<string>();
        for (const c of cards) put(threadId, c, null, undefined, returned);
      });
    },
    rename(threadId: string, id: string, title: string) {
      change(threadId, () => setTitle(folder(threadId, id), title));
    },
    /** Deletes for good; only what is in the trash, a folder with everything in it. Returns it for the files. */
    purge: (threadId: string, ids: readonly string[]) =>
      change(threadId, () => {
        const out = new Map<string, Row>();
        for (const id of ids) {
          const r = row(threadId, id);
          if (r.deleted_at === null) continue;
          out.set(id, r);
          if (r.kind === "folder") for (const c of db.prepare("SELECT * FROM artifacts WHERE parent = ?").all(id) as Row[]) out.set(c.id, c);
        }
        // A message already in flight can acknowledge the deletion by its original sequence.
        const remember = db.prepare(`INSERT INTO pending_deletions (thread_id, id, title, kind, rev, user_seq)
          SELECT thread_id, id, title, kind, rev, user_seq FROM artifacts WHERE id = ? AND deleted_by = 'user' AND user_seq > ?`);
        const told = toldAll(threadId);
        const files: File[] = [];
        for (const [id, r] of out) {
          remember.run(id, told);
          files.push(...forgetCard(r));
          db.prepare("DELETE FROM artifacts WHERE id = ?").run(id);
        }
        return { ids: [...out.keys()], files };
      }),
  };
}
