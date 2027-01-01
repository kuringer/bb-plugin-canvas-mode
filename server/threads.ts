// A thread comes to a canvas of another one, leaves it, or is deleted.
import type { Comments } from "./comments";
import { CanvasError, type Db, type Row } from "./db";
import type { Members } from "./members";
import type { File, Versions } from "./versions";

type Deps = {
  db: Db; members: Members; comments: Comments; versions: Versions;
  change(threadId: string, work: (version: number) => void): void;
  onChange(threadId: string): void;
  count(threadId: string): number;
};

/** What the page told the user: which canvas the thread has, which one it gets, and whether its cards go along. */
export type Seen = { canvas?: string; to?: string; moves?: boolean };

export function threadsOf({ db, members, comments, versions, change, onChange, count }: Deps) {
  const forgotten = new Set<string>();
  /** The user decided about the canvas they saw. Another window may have given the thread another one since. */
  function check(threadId: string, canvas: string | undefined) {
    if (canvas !== undefined && canvas !== members.home(threadId)) throw new CanvasError("This thread has another canvas now.");
    // The cards stay behind, and the comments on them would be lost without a word.
    if (members.others(threadId).length && comments.list(threadId).some((c) => c.state === "draft")) throw new CanvasError("Send or remove your comments first.");
  }
  /** Everyone on a shared canvas has a row in `members`: a canvas with the name of a thread without one has outlived it. */
  const gone = (threadId: string) => forgotten.has(threadId) || !members.together(threadId).includes(threadId);
  return {
    gone,
    /** From now on the thread has the canvas of `withId`. Its own cards go there too, unless others have them with it. */
    share(threadId: string, withId: string, { canvas, to, moves }: Seen = {}) {
      if (members.home(threadId) === members.home(withId)) return;
      if (gone(threadId)) throw new CanvasError("The thread is deleted.");
      check(threadId, canvas);
      if (to !== undefined && to !== members.home(withId)) throw new CanvasError("That thread has another canvas now. Close this and choose again.");
      const left = members.others(threadId);
      // The others may have left since the page said that the cards stay with them.
      if (moves === false && !left.length && count(threadId)) throw new CanvasError("Your cards would move too. Close this and choose again.");
      change(withId, (v) => {
        members.join(threadId, withId, v);
        // Comments on cards a thread had before can come back.
        for (const id of members.together(threadId)) comments.checkLimit(id);
      });
      for (const id of left) onChange(id);
    },
    /** The thread starts an empty canvas, the cards stay with the others. */
    leave(threadId: string, canvas?: string) {
      const left = members.others(threadId);
      if (!left.length) return;
      check(threadId, canvas);
      change(threadId, (v) => members.leave(threadId, v));
      for (const id of left) onChange(id);
    },
    /** The thread is gone: return all its files, including the trash and saved versions. Nothing while another thread has the canvas. */
    forget(threadId: string): File[] {
      const left = members.others(threadId);
      forgotten.add(threadId);
      const files = db.transaction(() => {
        comments.forget(threadId);
        const canvasId = members.forget(threadId);
        if (canvasId === null) return [];
        const cards = db.prepare("SELECT id, kind, content FROM artifacts WHERE thread_id = ?").all(canvasId) as Pick<Row, "id" | "kind" | "content">[];
        for (const table of ["links", "pending_deletions", "seen", "artifacts"]) db.prepare(`DELETE FROM ${table} WHERE thread_id = ?`).run(canvasId);
        members.dropCanvas(canvasId);
        return cards.flatMap(versions.forgetCard);
      })();
      for (const id of left) onChange(id);
      return files;
    },
  };
}
