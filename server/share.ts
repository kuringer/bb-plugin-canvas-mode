// How a thread gets the canvas of another one: the user picks it on the canvas page, or the first message asks for it.
import type { BbPluginApi, MessageDispatchHookContext } from "@get-bb/plugin-sdk";
import type { Listed, Shareable } from "../shared/model";
import { CanvasError } from "./db";
import type { Store } from "./store";
import type { Seen } from "./threads";

type Blocks = MessageDispatchHookContext["input"]["blocks"];

/** The pill in the message box and the line `@canvas:thr_…`, for an agent or a script that starts a thread. */
export const PILL = "canvas";
/** Alone on its line: words about it, a quote or an example in a block of code share nothing. */
const CODE = /^[ \t]*((`|~)\2{2,})[\s\S]*?(?:^[ \t]*\1\2*[ \t]*$|(?![\s\S]))/gm;
const LINE = new RegExp(`^@${PILL}:(thr_[a-z0-9]+)[ \\t]*$`, "m");
const THREADS = /\bthr_[a-z0-9]+/g;

/** The thread whose canvas the message asks for. */
function asked(blocks: Blocks): string | undefined {
  for (const block of blocks) {
    if (block.type !== "text" || block.visibility === "agent-only") continue;
    for (const { resource: r } of block.mentions) if (r.kind === "plugin" && r.pluginId === "canvas-mode" && r.itemId.startsWith(`${PILL}:`)) return r.itemId.slice(PILL.length + 1);
    const line = LINE.exec(block.text.replace(CODE, ""));
    if (line) return line[1];
  }
  return undefined;
}

export function sharingOf(bb: BbPluginApi, store: Store, list: () => Promise<Listed[]>) {
  function share(threadId: string, withId: string, seen?: Seen) {
    if (!store.count(withId)) throw new CanvasError("There is nothing on that canvas.");
    store.share(threadId, withId, seen);
  }

  bb.ui.registerMentionProvider({
    id: PILL,
    label: "Canvases",
    // The button over the message box inserts it. A list of canvases under every @ would be in the way.
    search: () => [],
    resolve: (threadId) => ({ context: `The user continues on the canvas of the thread ${threadId}: this thread shares it. Look at its cards with canvas_mode_read.` }),
  });

  /** What the first message of the thread names. */
  async function mentioned(threadId: string): Promise<Set<string>> {
    const [first] = await bb.sdk.threads.events.list({ threadId, types: ["client/turn/requested"], order: "asc", limit: 1 }).catch(() => []);
    if (first?.type !== "client/turn/requested" || !first.data?.input) return new Set();
    return new Set(JSON.stringify(first.data.input).match(THREADS));
  }

  return {
    share,
    async offers(threadId: string): Promise<Shareable[]> {
      const [canvases, named] = await Promise.all([list(), mentioned(threadId)]);
      const own = store.home(threadId);
      return canvases
        .filter((c) => c.title !== null && store.home(c.threadId) !== own)
        .map((c) => ({ threadId: c.threadId, title: c.title ?? "", archived: c.archived, canvas: store.home(c.threadId), cards: c.cards.length, mentioned: store.threadsOn(store.home(c.threadId)).some((id) => named.has(id)) }))
        .sort((a, b) => Number(b.mentioned) - Number(a.mentioned));
    },
    /** Before the first turn starts, so its session has the tools and the cards at once. bb may run the hook again for the same message: the second time nothing changes. */
    first(threadId: string, blocks: Blocks) {
      const withId = asked(blocks);
      if (!withId || withId === threadId || store.home(withId) === store.home(threadId)) return;
      try {
        share(threadId, withId);
        // No session runs yet.
        store.reloaded(threadId);
      } catch (e) {
        // The message matters more than the canvas.
        bb.log.warn(`canvas-mode: ${threadId} did not get the canvas of ${withId}: ${e instanceof Error ? e.message : String(e)}`);
      }
    },
  };
}
