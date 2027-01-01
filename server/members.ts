// Which canvas a thread has. Alone it has its own, called by the id of the thread; sharing puts more threads on 1 canvas.
// `thread_id` of cards, arrows, pending deletions and `seen` is the id of the CANVAS. What belongs to the agent of a thread
// (comments, deliveries, whether its session has the tools, which arrows it knows) stays under the id of the thread.
import { type Db, newId, type Row } from "./db";

type Canvas = { version: number; sent_version: number };
/** Free space between the cards that were there and those that came with a thread. */
const APART = 160;

export function membersOf(db: Db) {
  const find = db.prepare("SELECT canvas_id FROM members WHERE thread_id = ?");
  const all = db.prepare("SELECT thread_id FROM members WHERE canvas_id = ? ORDER BY rowid");
  /** The id of the canvas. Takes a thread, never an id it has returned: a thread may have left the canvas that has its name. */
  const home = (threadId: string) => (find.get(threadId) as { canvas_id: string } | undefined)?.canvas_id ?? threadId;
  /** The threads on a canvas, in the order they came. Takes the id of the canvas: without a row it is the thread itself. */
  const threadsOn = (canvasId: string) => {
    const threads = (all.all(canvasId) as { thread_id: string }[]).map((m) => m.thread_id);
    return threads.length ? threads : [canvasId];
  };
  /** All threads on the canvas of this one, with it. */
  const together = (threadId: string) => threadsOn(home(threadId));
  const others = (threadId: string) => together(threadId).filter((id) => id !== threadId);
  const row = (id: string) => db.prepare("SELECT version, sent_version FROM canvases WHERE thread_id = ?").get(id) as Canvas;
  const ensure = (id: string) => db.prepare("INSERT INTO canvases (thread_id) VALUES (?) ON CONFLICT DO NOTHING").run(id);
  const set = (threadId: string, canvasId: string) => db.prepare("INSERT INTO members (thread_id, canvas_id) VALUES (?, ?) ON CONFLICT DO UPDATE SET canvas_id = excluded.canvas_id").run(threadId, canvasId);

  /** Nobody has the canvas any more. The row with its id may also hold the state of a thread that left it: then it stays. */
  const dropCanvas = (id: string) => db.prepare("DELETE FROM canvases WHERE thread_id = @id AND NOT EXISTS (SELECT 1 FROM members WHERE thread_id = @id)").run({ id });

  /** The cards of canvas `from` go under those of `to`, with their trash, arrows and history. */
  function move(threadId: string, from: string, to: string, sent: number, v: number) {
    const edges = (id: string) => db.prepare("SELECT min(x) AS x, min(y) AS y, max(y + h) AS bottom FROM artifacts WHERE thread_id = ? AND parent IS NULL AND deleted_at IS NULL").get(id) as Pick<Row, "x" | "y"> & { bottom: number | null };
    const was = edges(to), come = edges(from);
    const by = was.bottom === null || come.bottom === null ? { x: 0, y: 0 } : { x: was.x - come.x, y: Math.round(was.bottom + APART - come.y) };
    // What the user changed and the agent of the coming thread was not told yet stays news, for the agents that were there too.
    // The user has just brought them, they are no news. What the agents there made stays as the user has seen it.
    db.prepare("INSERT OR REPLACE INTO seen (thread_id, id, at) SELECT ?, id, ? FROM artifacts WHERE thread_id = ?").run(to, Date.now(), from);
    db.prepare("DELETE FROM seen WHERE thread_id = ?").run(from);
    db.prepare(`UPDATE artifacts SET thread_id = @to, user_seq = iif(user_seq > @sent, @v, 0),
      x = x + iif(parent IS NULL, @x, 0), y = y + iif(parent IS NULL, @y, 0), home_x = home_x + @x, home_y = home_y + @y WHERE thread_id = @from`).run({ ...by, from, to, sent, v });
    db.prepare(`UPDATE links SET thread_id = @to, user_seq = iif(EXISTS (SELECT 1 FROM link_known k WHERE k.thread_id = @threadId AND k.from_id = links.from_id AND k.to_id = links.to_id AND k.known IS links.label), 0, @v)
      WHERE thread_id = @from`).run({ threadId, from, to, v });
    db.prepare("UPDATE pending_deletions SET thread_id = ?, user_seq = ? WHERE thread_id = ?").run(to, v, from);
  }

  const away = (threadId: string) => JSON.parse((db.prepare("SELECT away FROM canvases WHERE thread_id = ?").get(threadId) as { away: string } | undefined)?.away ?? "{}") as Record<string, number>;
  const setAway = (threadId: string, to: Record<string, number>) => db.prepare("UPDATE canvases SET away = ? WHERE thread_id = ?").run(JSON.stringify(to), threadId);

  /** The thread goes, the others keep the canvas. They see who is there, so for them it is a new version. What its agent knows of it stays, for when it comes back. */
  function quit(threadId: string, canvasId: string) {
    setAway(threadId, { ...away(threadId), [canvasId]: row(threadId).sent_version });
    db.prepare("UPDATE canvases SET working = '[]' WHERE thread_id = ?").run(threadId);
    db.prepare("UPDATE canvases SET version = version + 1 WHERE thread_id = ?").run(canvasId);
  }

  return {
    home, threadsOn, together, others, dropCanvas,
    /** Inside a change of `withId` at version `v`. A thread that shares already leaves its canvas to the others. */
    join(threadId: string, withId: string, v: number) {
      ensure(threadId);
      const from = home(threadId), to = home(withId), alone = !others(threadId).length;
      const { sent_version: sent } = row(threadId);
      // Back on a canvas it has left: what the user did there since its last message is news. For a new one nothing is, its agent looks.
      const { [to]: heard, ...left } = away(threadId);
      // The pages and messages of both threads compare versions: for neither may it go back.
      const next = Math.max(v, row(from).version + 1);
      db.prepare("UPDATE canvases SET version = ? WHERE thread_id = ?").run(next, to);
      if (alone) {
        // The agents there learn what the agent of this thread knows. An arrow the user drew and it was not told of is news for all.
        for (const id of together(withId)) db.prepare(`INSERT INTO link_known (thread_id, from_id, to_id, known)
          SELECT ?, from_id, to_id, k.known FROM link_known k JOIN links l USING (from_id, to_id) WHERE k.thread_id = ? AND l.thread_id = ? AND l.gone = 0
          ON CONFLICT DO UPDATE SET known = excluded.known`).run(id, threadId, from);
      } else quit(threadId, from);
      db.prepare(`INSERT INTO link_known (thread_id, from_id, to_id, known) SELECT ?, from_id, to_id, iif(gone, NULL, label) FROM links WHERE thread_id = ? AND (user_seq <= ? OR (gone = 0 AND made_by = 'agent'))
        ON CONFLICT DO UPDATE SET known = excluded.known`).run(threadId, to, heard ?? next);
      if (alone) move(threadId, from, to, sent, next);
      for (const id of together(withId)) set(id, to);
      set(threadId, to);
      if (alone) dropCanvas(from);
      // Its agent learns of the shared canvas with its next turn. What was there is no change for it.
      db.prepare("UPDATE canvases SET enabled = 1, reload = 1, sent_version = ?, joined = ? WHERE thread_id = ?").run(heard ?? next - 1, next, threadId);
      setAway(threadId, alone ? left : { ...left, [from]: sent });
    },
    /** Inside a change at version `v`: the thread gets an empty canvas, the cards stay with the others. */
    leave(threadId: string, v: number) {
      const from = home(threadId);
      // Never an id that was there before: a page or `away` may still mean the old canvas by it.
      const to = `canvas_${newId(db)}`;
      ensure(to);
      db.prepare("UPDATE canvases SET version = ? WHERE thread_id = ?").run(v + 1, to);
      set(threadId, to);
      quit(threadId, from);
      db.prepare("UPDATE canvases SET reload = enabled, sent_version = ? WHERE thread_id = ?").run(v + 1, threadId);
    },
    /** The thread is gone. Returns the id of its canvas when nobody else has it. */
    forget(threadId: string): string | null {
      const canvasId = home(threadId), last = !others(threadId).length;
      if (!last) quit(threadId, canvasId);
      db.prepare("DELETE FROM members WHERE thread_id = ?").run(threadId);
      db.prepare("DELETE FROM link_known WHERE thread_id = ?").run(threadId);
      // The canvas the others have may carry its name.
      if (!db.prepare("SELECT 1 FROM members WHERE canvas_id = ?").get(threadId)) db.prepare("DELETE FROM canvases WHERE thread_id = ?").run(threadId);
      return last ? canvasId : null;
    },
  };
}
export type Members = ReturnType<typeof membersOf>;
