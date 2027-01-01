// bb-plugin-canvas-mode backend: one canvas per thread (server/store.ts), agent tools (server/tools.ts), RPC for the page.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { delivery } from "./server/delivery";
import { guideAgents, SIDE_CHAT } from "./server/guide";
import { listOf } from "./server/list";
import { registerMedia } from "./server/media";
import { canvasContext, commentLine } from "./server/message";
import { newsOf } from "./server/news";
import { sharingOf } from "./server/share";
import { openStore } from "./server/store";
import { registerTools } from "./server/tools";
import { turnsOf } from "./server/turns";
import { chatTag, contract, LIST_TAG } from "./shared/contract";
import { TITLE_MAX } from "./shared/model";

/** bb refuses the message when a hook takes 10 seconds. */
const RELEASE_MS = 8000;

export default function plugin(bb: BbPluginApi) {
  // Read by the page (`start` in app/host.ts).
  bb.settings.define({
    start: {
      type: "select",
      label: "When you open a canvas",
      description: "A canvas you have not opened in this browser yet is always shown whole.",
      options: ["last", "whole"],
      experimental_optionLabels: { last: "Where I left off", whole: "The whole canvas" },
      default: "last",
    },
    // Read by the page (`navigation` in app/host.ts).
    navigation: {
      type: "boolean",
      label: "Experimental navigation",
      description: "A strip over the message box with a line for every card. Point at a line to see the card, click it to go there. It shows when the canvas has 4 cards or more.",
      default: false,
    },
  });
  const refreshList = () => bb.rpc.experimental_invalidate([LIST_TAG]);
  const refreshChat = (threadId: string) => bb.rpc.experimental_invalidate([chatTag(threadId)]);
  const store = openStore(bb, (threadId) => {
    bb.realtime.publish("changed", { threadId });
    refreshChat(threadId);
    refreshList();
  });
  const turns = turnsOf(bb, store);
  const news = newsOf(bb.storage.database(), store.home);
  const list = listOf(bb, store);
  const sharing = sharingOf(bb, store, list);
  const media = registerMedia(bb);
  store.clearAllWorking();
  const messages = delivery(bb, store);
  registerTools(bb, store, media);
  guideAgents(bb, store);

  /** A change that answers with the canvas after it. */
  const shown = <I extends { threadId: string; known?: string[] }>(change: (input: I) => unknown) => (input: I) => {
    change(input);
    return store.snapshot(input.threadId, input.known);
  };

  bb.rpc.register(contract, {
    async open({ threadId, known }) {
      await messages.reconcile(threadId);
      return store.snapshot(threadId, known);
    },
    canvas: ({ threadId, known }) => store.snapshot(threadId, known),
    list,
    counts: ({ keys }) => Object.fromEntries(keys.map((id) => [id, store.count(id)])),
    turns: ({ threadId }) => turns.list(threadId),
    cards: ({ threadId, cards }) => store.cards(threadId, cards.map((c) => c.id)),
    news: ({ threadId, seen }) => news.list(threadId, seen),
    versions: ({ threadId, id }) => store.versions(threadId, id),
    version: ({ threadId, id, n }) => ({ content: store.version(threadId, id, n) }),
    revert: shown(({ threadId, id, n, rev }) => store.revert(threadId, id, n, "user", rev)),
    layout: ({ threadId, items }) => ({ version: store.layout(threadId, items, "user") }),
    addNote({ threadId, text, x, y, parent }) {
      store.enable(threadId);
      return store.create(threadId, { kind: "note", title: "Note", content: text, x, y, parent }, "user");
    },
    async addFile({ threadId, known, parent, upload, name, size, pixels, ...place }) {
      const stored = await media.adopt({ upload, name, size, pixels });
      // The page tries again when the answer got lost: the card is here, or in the trash meanwhile.
      const was = store.withFile(threadId, stored);
      if (was) {
        // On another canvas when the thread left it meanwhile. A file has 1 card, so it stays there.
        if (was.here) store.restore(threadId, [was.id]);
        return { id: was.id, snapshot: store.snapshot(threadId, known) };
      }
      let id: string;
      try {
        store.enable(threadId);
        // The folder may have gone while the file was on its way.
        const inside = store.live(threadId).some((a) => a.id === parent && a.kind === "folder");
        id = store.create(threadId, { ...stored, ...place, title: name.slice(0, TITLE_MAX), parent: inside ? parent : null }, "user").id;
      } catch (e) {
        await media.drop([stored]);
        throw e;
      }
      // Out of the try: the card owns the file now.
      return { id, snapshot: store.snapshot(threadId, known) };
    },
    saveNote: ({ threadId, id, baseRev, text }) => store.saveNote(threadId, id, baseRev, text),
    remove: shown(({ threadId, ids }) => store.remove(threadId, ids, "user")),
    restore: shown(({ threadId, ids }) => store.restore(threadId, ids)),
    arrange: shown(({ threadId, items }) => store.layout(threadId, items, "user")),
    group({ threadId, ids, x, y, known }) {
      const id = store.folders.group(threadId, ids, "user", x === undefined || y === undefined ? undefined : { x, y });
      return { id, snapshot: store.snapshot(threadId, known) };
    },
    ungroup: shown(({ threadId, id }) => store.folders.ungroup(threadId, id)),
    regroup: shown(({ threadId, id, items }) => store.regroup(threadId, id, items)),
    rename: shown(({ threadId, id, title }) => store.folders.rename(threadId, id, title)),
    link: shown(({ threadId, links }) => store.links.put(threadId, links, "user")),
    unlink: shown(({ threadId, links }) => store.links.drop(threadId, links, "user")),
    shareable: ({ threadId }) => sharing.offers(threadId),
    share: shown(({ threadId, withId, canvas }) => sharing.share(threadId, withId, canvas)),
    leave: shown(({ threadId, canvas }) => store.leave(threadId, canvas)),
    trash: ({ threadId }) => store.folders.trash(threadId),
    async purge({ threadId, ids, known }) {
      const gone = store.folders.purge(threadId, ids);
      await media.drop(gone.files);
      return { ids: gone.ids, snapshot: store.snapshot(threadId, known) };
    },
    putComment: shown(({ threadId, draft, edit }) => store.putComment(threadId, draft, edit)),
    seenComment: shown(({ threadId, id, seq }) => store.seenComment(threadId, id, seq)),
    dropComment: shown(({ threadId, id, seq }) => store.dropComment(threadId, id, seq)),
    compose({ threadId, selected, folder, viewing, locations }) {
      // Before the message goes out: the turn it starts needs the tools it talks about.
      store.enable(threadId);
      const all = store.live(threadId);
      const card = viewing && all.find((a) => a.id === viewing.id && a.n !== viewing.n && a.kept);
      const looking = card && store.versions(threadId, card.id).some((v) => v.n === viewing.n) ? { card, n: viewing.n } : undefined;
      const changes = store.userChanges(threadId);
      store.links.offer(threadId, changes.version, changes.links);
      // Only refresh the address. Text, target card and original quote always come from the stored draft.
      const drafts = store.drafts(threadId).map((c) => {
        const at = locations?.find((p) => p.id === c.id && p.seq === c.seq)?.anchor;
        return at && at.rev === all.find((a) => a.id === c.artifactId)?.rev && at.kind === c.anchor.kind &&
          at.quote === c.anchor.quote && (at.rev === c.anchor.rev || at.quote.trim())
          ? { ...c, anchor: at } : c;
      });
      const visible = drafts.map(commentLine).join("\n");
      return { visible, text: canvasContext({ looking, selected: all.filter((a) => selected.includes(a.id)), open: all.find((a) => a.id === folder), changes, all, drafts, shared: store.others(threadId).length > 0 }), version: changes.version, comments: drafts.map((c) => c.id) };
    },
    async sent({ known, ...receipt }) {
      await messages.receipt(receipt);
      return store.snapshot(receipt.threadId, known);
    },
  });

  /**
   * bb gives an agent its tools when the session starts, not in a running one. A thread whose canvas was just turned on
   * (from the canvas, or by the first card the agent made from the chat) therefore releases its idle session before the next turn; that turn starts it again with the same history and
   * the tools. Only here: bb runs this hook under one lock, so no turn can start while the stop is on its way, and a
   * stop at any other time could interrupt one.
   */
  const releases = new Map<string, { late: boolean; stopping: boolean; done: Promise<void> }>();
  bb.experimental_hooks.on("message.dispatch", async ({ thread, attempt, input }) => {
    if (attempt !== "start-turn" || thread.originPluginId === SIDE_CHAT) return { action: "proceed" };
    if (thread.status === "pending") sharing.first(thread.id, input.blocks);
    if (!store.needsReload(thread.id)) return { action: "proceed" };
    // A message sent again during a slow stop waits for that stop, it does not send another one.
    const release = releases.get(thread.id) ?? { late: false, stopping: false, done: Promise.resolve() };
    if (!releases.has(thread.id)) {
      releases.set(thread.id, release);
      release.done = releaseSession(thread.id, release).finally(() => releases.delete(thread.id));
    }
    await Promise.race([release.done, new Promise((next) => setTimeout(next, RELEASE_MS).unref())]);
    release.late = true;
    // A stop still on its way would hit the new turn. Not "wait": Send now on a queued message skips this hook.
    return release.stopping ? { action: "reject", message: "The agent is still restarting. Send the message again in a moment." } : { action: "proceed" };
  });
  async function releaseSession(threadId: string, release: { late: boolean; stopping: boolean }) {
    try {
      const { status } = await bb.sdk.threads.get({ threadId });
      if (status !== "idle" && status !== "error") return;
      // A stop would also kill what the agent left running in the background, for example a dev server.
      const { backgroundTasks } = await bb.sdk.threads.experimental_backgroundTasks.list({ threadId });
      if (backgroundTasks.some((t) => t.taskStatus === "running" || t.taskStatus === "pending" || t.taskStatus === "paused")) return;
      if (release.late) return;
      release.stopping = true;
      const stopped = await bb.sdk.threads.stop({ threadId });
      // Still stopping = the machine did not confirm it. The next turn asks again.
      if (stopped.status !== "stopping") store.reloaded(threadId);
    } catch (e) {
      bb.log.warn(`canvas-mode: agent session of ${threadId} was not released: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      release.stopping = false;
    }
  }
  const turnEnded = (failed: boolean) => async ({ thread }: { thread: { id: string; failedTurn: { turnRequestId: string } | null } }) => {
    await messages.end(thread.id, failed, thread.failedTurn?.turnRequestId);
    await messages.reconcile(thread.id);
    // What comes next belongs to another reply.
    refreshChat(thread.id);
    // bb may have named the thread meanwhile, it has no event for that.
    if (store.count(thread.id)) refreshList();
  };
  // The turns went on without the plugin while it was loading.
  for (const id of store.pendingThreads()) messages.reconcile(id).catch((e) => bb.log.warn(`canvas-mode: comments of ${id} wait for the next look: ${e}`));
  bb.events.on("thread.idle", turnEnded(false));
  bb.events.on("thread.failed", turnEnded(true));
  // The list shows which threads are in the archive.
  bb.events.on("thread.archived", refreshList);
  bb.events.on("thread.unarchived", refreshList);
  bb.events.on("thread.deleted", async ({ thread }) => {
    turns.forget(thread.id);
    const files = store.forget(thread.id);
    refreshChat(thread.id);
    refreshList();
    await media.drop(files);
  });
}
