// What the agent made or changed since the user last saw it, for the strip of cards over the message box. Kept by time, not by
// `rev`: a rename or an edit of the user is no news for them.
import type { News } from "../shared/model";
import { type Db, LIVE } from "./db";

/** The row of the canvas itself: everything up to its time is seen. */
const ALL = "";

export function newsOf(db: Db) {
  const see = db.prepare("INSERT INTO seen (thread_id, id, at) VALUES (?, ?, ?) ON CONFLICT DO UPDATE SET at = max(at, excluded.at)");
  return {
    /** `seen` = cards the user has just looked at, with the `at` they had. The first question makes all cards of the canvas seen. */
    list: db.transaction((threadId: string, seen: readonly { id: string; at: number }[] = []): Record<string, News> => {
      db.prepare("INSERT OR IGNORE INTO seen (thread_id, id, at) VALUES (?, ?, ?)").run(threadId, ALL, Date.now());
      for (const { id, at } of seen) if (id !== ALL) see.run(threadId, id, at);
      const rows = db.prepare(`
        SELECT id, updated, made, max(made, changed) AS wrote, before FROM (
          SELECT a.id, a.updated_at AS updated, iif(a.created_by = 'agent', a.created_at, 0) AS made,
            coalesce(json_extract(a.changes, '$[#-1]'), 0) AS changed,
            (SELECT max(s.at) FROM seen s WHERE s.thread_id = a.thread_id AND s.id IN (a.id, '${ALL}')) AS before
          FROM artifacts a WHERE a.thread_id = ? AND ${LIVE})`).all(threadId) as { id: string; updated: number; made: number; wrote: number; before: number }[];
      return Object.fromEntries(rows.map((r) => [r.id, { at: Math.max(r.updated, r.wrote), state: r.wrote <= r.before ? "seen" : r.made > r.before ? "new" : "changed" }]));
    }),
    forget: (threadId: string) => void db.prepare("DELETE FROM seen WHERE thread_id = ?").run(threadId),
  };
}
