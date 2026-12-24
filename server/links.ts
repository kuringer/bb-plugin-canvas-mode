// Arrows between cards. A row keeps only the 2 ids and the words: where the line runs follows from where the cards lie.
// An arrow is listed while both its cards are; one in the trash hides it, coming back brings it back.
import type { Actor, Link } from "../shared/model";
import { CanvasError, type Db, LIVE, type Row } from "./db";

type Deps = {
  db: Db;
  liveRow(threadId: string, id: string): Row;
  change<T>(threadId: string, work: (version: number) => T): T;
};
type Ends = Pick<Link, "from" | "to">;
/** What the user did with arrows since the last message. */
export type UserLinks = { drawn: Link[]; removed: Link[] };

export function linksOf({ db, liveRow, change }: Deps) {
  const alive = (end: string) => `EXISTS (SELECT 1 FROM artifacts a WHERE a.id = l.${end} AND ${LIVE})`;
  const select = `SELECT from_id AS "from", to_id AS "to", label, made_by AS madeBy FROM links l WHERE l.thread_id = ? AND ${alive("from_id")} AND ${alive("to_id")}`;
  const list = (threadId: string) => db.prepare(`${select} AND l.gone = 0 ORDER BY l.rowid`).all(threadId) as Link[];

  function put(threadId: string, version: number, { from, to, label }: Ends & { label?: string }, by: Actor) {
    if (from === to) throw new CanvasError("An arrow needs 2 different cards.");
    liveRow(threadId, from);
    liveRow(threadId, to);
    // Without `label` the words of an arrow that is still there stay. The author is who wrote the words: an undo that puts
    // back an arrow of the agent must not pass its words off as the user's.
    db.prepare(`INSERT INTO links (thread_id, from_id, to_id, label, made_by, user_seq) VALUES (@threadId, @from, @to, @label, @by, @seq)
      ON CONFLICT (from_id, to_id) DO UPDATE SET label = @label, made_by = CASE WHEN label = @label THEN made_by ELSE @by END, gone = 0, user_seq = @seq`)
      .run({ threadId, from, to, label: label?.replace(/\s+/g, " ").trim() ?? list(threadId).find((l) => l.from === from && l.to === to)?.label ?? "", by, seq: by === "user" ? version : 0 });
  }
  function drop(threadId: string, version: number, { from, to }: Ends, by: Actor) {
    if (by === "agent") db.prepare("DELETE FROM links WHERE thread_id = ? AND from_id = ? AND to_id = ?").run(threadId, from, to);
    else db.prepare("UPDATE links SET gone = 1, user_seq = ? WHERE thread_id = ? AND from_id = ? AND to_id = ? AND gone = 0").run(version, threadId, from, to);
  }

  return {
    list,
    put: (threadId: string, link: Ends & { label: string }, by: Actor) => change(threadId, (v) => put(threadId, v, link, by)),
    drop: (threadId: string, ends: Ends, by: Actor) => change(threadId, (v) => drop(threadId, v, ends, by)),
    /** All or nothing: 1 wrong id and no arrow changes. */
    edit: (threadId: string, items: readonly (Ends & { label?: string; remove?: true })[]) =>
      change(threadId, (v) => {
        for (const i of items) {
          if (!i.remove) put(threadId, v, i, "agent");
          else if (list(threadId).some((l) => l.from === i.from && l.to === i.to)) drop(threadId, v, i, "agent");
          else throw new CanvasError(`There is no arrow ${i.from} -> ${i.to}.`);
        }
      }),
    byUser(threadId: string, since: number): UserLinks {
      const changed = (gone: number) => db.prepare(`${select} AND l.gone = ? AND l.user_seq > ? ORDER BY l.user_seq`).all(threadId, gone, since) as Link[];
      return { drawn: changed(0), removed: changed(1) };
    },
    forgetCard: (id: string) => void db.prepare("DELETE FROM links WHERE from_id = ? OR to_id = ?").run(id, id),
  };
}
