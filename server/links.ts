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
type LinkRow = { label: string; made_by: Actor; gone: number; known: string | null; agent_words: string; offered: string };
/** What the user did with arrows and the agent does not know yet. */
export type UserLinks = { drawn: Link[]; removed: Link[] };
/** What the message composed at a version says about an arrow, null = removed. */
type Offer = [version: number, label: string | null];
/** An undo goes back 100 steps. */
const WORDS = 100;

export function linksOf({ db, liveRow, change }: Deps) {
  const alive = (end: string) => `EXISTS (SELECT 1 FROM artifacts a WHERE a.id = l.${end} AND ${LIVE})`;
  const both = `l.thread_id = ? AND ${alive("from_id")} AND ${alive("to_id")}`;
  const select = `SELECT from_id AS "from", to_id AS "to", label, made_by AS madeBy FROM links l WHERE ${both}`;
  const list = (threadId: string) => db.prepare(`${select} AND l.gone = 0 ORDER BY l.rowid`).all(threadId) as Link[];
  const row = (threadId: string, { from, to }: Ends) => db.prepare("SELECT * FROM links WHERE thread_id = ? AND from_id = ? AND to_id = ?").get(threadId, from, to) as LinkRow | undefined;

  function put(threadId: string, version: number, { from, to, label: words }: Ends & { label: string }, by: Actor) {
    if (from === to) throw new CanvasError("An arrow needs 2 different cards.");
    liveRow(threadId, from);
    liveRow(threadId, to);
    const was = row(threadId, { from, to });
    const label = words.replace(/\s+/g, " ").trim();
    const mine: string[] = JSON.parse(was?.agent_words ?? "[]");
    // The author is who wrote the words. An undo sends old words of the agent back in the user's name: they stay the agent's.
    // One the agent draws over a removed arrow is its own.
    const same = was?.label === label && !(by === "agent" && was.gone);
    const author = same ? was.made_by : mine.includes(label) ? "agent" : by;
    if (by === "agent" && author === "agent" && !mine.includes(label)) mine.push(label);
    db.prepare(`INSERT INTO links (thread_id, from_id, to_id, label, made_by, user_seq, known, agent_words) VALUES (@threadId, @from, @to, @label, @author, @seq, @known, @mine)
      ON CONFLICT (from_id, to_id) DO UPDATE SET label = @label, made_by = @author, gone = 0, user_seq = max(user_seq, @seq), known = @known, agent_words = @mine${by === "agent" ? ", offered = '[]'" : ""}`)
      .run({ threadId, from, to, label, author, seq: by === "user" ? version : 0, known: by === "agent" ? label : was?.known ?? null, mine: JSON.stringify(mine.slice(-WORDS)) });
  }
  function drop(threadId: string, version: number, { from, to }: Ends, by: Actor) {
    db.prepare(`UPDATE links SET gone = 1, ${by === "agent" ? "known = NULL, offered = '[]'" : "user_seq = @version"} WHERE thread_id = @threadId AND from_id = @from AND to_id = @to AND gone = 0`)
      .run({ threadId, from, to, ...(by === "user" && { version }) });
  }

  return {
    list,
    put: (threadId: string, links: readonly (Ends & { label: string })[], by: Actor) => change(threadId, (v) => { for (const l of links) put(threadId, v, l, by); }),
    drop: (threadId: string, links: readonly Ends[], by: Actor) => change(threadId, (v) => { for (const l of links) drop(threadId, v, l, by); }),
    /** The agent's changes, all or nothing: 1 wrong id and no arrow changes. Returns those it must not draw: the user has just removed them. */
    edit: (threadId: string, items: readonly (Ends & { label?: string; remove?: true })[]): Ends[] =>
      change(threadId, (v) => {
        // For the whole list first: a second item for the same arrow must not draw it.
        const refused = new Set(items.filter((i) => { const was = row(threadId, i); return !i.remove && !!was?.gone && was.known !== null; }));
        // Told once, by the answer to this call: when the user then asks for the arrow, the agent can draw it.
        for (const { from, to } of refused) db.prepare("UPDATE links SET known = NULL, offered = '[]' WHERE thread_id = ? AND from_id = ? AND to_id = ?").run(threadId, from, to);
        return items.filter((i) => {
          if (refused.has(i)) return true;
          const now = list(threadId).find((l) => l.from === i.from && l.to === i.to);
          if (i.remove) {
            if (!now) throw new CanvasError(`There is no arrow ${i.from} -> ${i.to}.`);
            drop(threadId, v, i, "agent");
            return false;
          }
          // An arrow that is there and no words for it: nothing to change, what the user wrote stays theirs to tell.
          if (!now || i.label !== undefined) put(threadId, v, { ...i, label: i.label ?? "" }, "agent");
          return false;
        });
      }),
    byUser(threadId: string): UserLinks {
      const changed = (what: string) => db.prepare(`${select} AND ${what} ORDER BY l.user_seq, l.rowid`).all(threadId) as Link[];
      return { drawn: changed("l.gone = 0 AND l.known IS NOT l.label"), removed: changed("l.gone = 1 AND l.known IS NOT NULL") };
    },
    /** The agent has read these: it is not told of them again, and it is told when the user removes them. */
    seen: (links: readonly Link[]) => db.transaction(() => {
      for (const { from, to, label } of links) db.prepare("UPDATE links SET known = ?, offered = '[]' WHERE from_id = ? AND to_id = ?").run(label, from, to);
    })(),
    /** A message composed at `version` says this. Kept until it reaches the agent: meanwhile the arrows, and which of them are seen, can change. */
    offer: (threadId: string, version: number, { drawn, removed }: UserLinks) => db.transaction(() => {
      for (const l of [...drawn, ...removed.map((r) => ({ ...r, label: null }))]) {
        const offers = (JSON.parse(row(threadId, l)?.offered ?? "[]") as Offer[]).filter(([v]) => v !== version);
        db.prepare("UPDATE links SET offered = ? WHERE thread_id = ? AND from_id = ? AND to_id = ?").run(JSON.stringify([...offers, [version, l.label]]), threadId, l.from, l.to);
      }
    })(),
    /** The agent got the message composed at `version`. What it has changed itself since then stays as it knows it. */
    told(threadId: string, version: number) {
      const rows = db.prepare("SELECT from_id, to_id, known, offered FROM links WHERE thread_id = ? AND offered <> '[]'").all(threadId) as (Pick<LinkRow, "known" | "offered"> & { from_id: string; to_id: string })[];
      for (const r of rows) {
        const offers = JSON.parse(r.offered) as Offer[];
        const mine = offers.find(([v]) => v === version);
        db.prepare("UPDATE links SET known = ?, offered = ? WHERE from_id = ? AND to_id = ?")
          .run(mine ? mine[1] : r.known, JSON.stringify(offers.filter(([v]) => v > version)), r.from_id, r.to_id);
      }
    },
    forgetCard: (id: string) => void db.prepare("DELETE FROM links WHERE from_id = ? OR to_id = ?").run(id, id),
  };
}
