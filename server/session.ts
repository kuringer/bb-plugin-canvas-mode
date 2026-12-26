// Whether the canvas of a thread is in use, and whether the agent session already knows it.
import type { Db } from "./db";
import type { CanvasRow } from "./store";

type Deps = { db: Db; canvas(threadId: string): CanvasRow | undefined; change<T>(threadId: string, work: (version: number) => T): T };

export function sessionOf({ db, canvas, change }: Deps) {
  const turnOn = (threadId: string) => void db.prepare("UPDATE canvases SET enabled = 1, reload = 1 WHERE thread_id = ? AND enabled = 0").run(threadId);
  return {
    /** Inside a change of the store. */
    turnOn,
    api: {
      /** The running session has them; one that waits for its restart has only those for a first card. */
      hasAllTools: (threadId: string) => canvas(threadId)?.enabled === 1 && canvas(threadId)?.reload === 0,
      /** Canvas mode of the thread: decides whether its agent gets all the canvas_mode_* tools or just those for a first card. On since the first card, note or message from the canvas, a look at an empty one costs the thread nothing. */
      enabled: (threadId: string) => canvas(threadId)?.enabled === 1,
      enable(threadId: string) {
        if (canvas(threadId)?.enabled === 1) return;
        change(threadId, () => turnOn(threadId));
      },
      /** The agent session of a new canvas still has to restart to get the tools. Kept here, so a plugin reload does not forget it. */
      needsReload: (threadId: string) => canvas(threadId)?.reload === 1,
      reloaded: (threadId: string) => void db.prepare("UPDATE canvases SET reload = 0 WHERE thread_id = ?").run(threadId),
    },
  };
}
