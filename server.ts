// bb-plugin-canvas-mode backend: one canvas per thread (server/store.ts), agent tools (server/tools.ts), RPC for the page.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { delivery } from "./server/delivery";
import { registerImages } from "./server/images";
import { canvasContext } from "./server/message";
import { openStore } from "./server/store";
import { registerTools } from "./server/tools";
import { contract } from "./shared/contract";

export default function plugin(bb: BbPluginApi) {
  const store = openStore(bb, (threadId) => bb.realtime.publish("changed", { threadId }));
  const images = registerImages(bb);
  store.clearAllWorking();
  const messages = delivery(bb, store);
  registerTools(bb, store, images);

  bb.rpc.register(contract, {
    async open({ threadId }) {
      store.enable(threadId);
      await messages.reconcile(threadId);
      await reloadAgent(threadId);
      return store.snapshot(threadId);
    },
    leave({ threadId }) {
      store.disableIfEmpty(threadId);
      return null;
    },
    canvas: ({ threadId }) => store.snapshot(threadId),
    layout: ({ threadId, items }) => ({ version: store.layout(threadId, items, "user") }),
    addNote: ({ threadId, text, x, y }) => store.create(threadId, { kind: "note", title: "Note", content: text, x, y }, "user"),
    saveNote: ({ threadId, id, baseRev, text }) => store.saveNote(threadId, id, baseRev, text),
    remove: ({ threadId, ids }) => ({ version: store.remove(threadId, ids, "user") }),
    restore: ({ threadId, ids }) => ({ version: store.restore(threadId, ids) }),
    putComment({ threadId, draft, edit }) {
      store.putComment(threadId, draft, edit);
      return store.snapshot(threadId);
    },
    dropComment({ threadId, id, seq }) {
      store.dropComment(threadId, id, seq);
      return store.snapshot(threadId);
    },
    compose({ threadId, selected, locations }) {
      const all = store.live(threadId);
      const changes = store.userChanges(threadId);
      // Only refresh the address. Text, target card and original quote always come from the stored draft.
      const drafts = store.drafts(threadId).map((c) => {
        const at = locations?.find((p) => p.id === c.id && p.seq === c.seq)?.anchor;
        return at && at.rev === all.find((a) => a.id === c.artifactId)?.rev && at.kind === c.anchor.kind &&
          at.quote === c.anchor.quote && (at.rev === c.anchor.rev || at.quote.trim())
          ? { ...c, anchor: at } : c;
      });
      return { text: canvasContext(all.filter((a) => selected.includes(a.id)), changes, all, drafts), version: changes.version, comments: drafts.map((c) => c.id) };
    },
    async sent(receipt) {
      await messages.receipt(receipt);
      return store.snapshot(receipt.threadId);
    },
  });

  /**
   * bb gives an agent its tools when the session starts, not in a running one. A thread that just switched to canvas
   * mode therefore releases its idle session; the next message starts it again with the same history and the tools.
   * A thread that is just working keeps its session until the turn ends.
   */
  async function reloadAgent(threadId: string) {
    if (!store.needsReload(threadId)) return;
    try {
      const { status } = await bb.sdk.threads.get({ threadId });
      if (status !== "idle" && status !== "error") return;
      await bb.sdk.threads.stop({ threadId });
      store.reloaded(threadId);
    } catch (e) {
      bb.log.warn(`canvas-mode: agent session of ${threadId} was not released: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const turnEnded = (failed: boolean) => async ({ thread }: { thread: { id: string; failedTurn: { turnRequestId: string } | null } }) => {
    await messages.end(thread.id, failed, thread.failedTurn?.turnRequestId);
    await messages.reconcile(thread.id);
    await reloadAgent(thread.id);
  };
  bb.events.on("thread.idle", turnEnded(false));
  bb.events.on("thread.failed", turnEnded(true));
  // A turn may have ended while the plugin was reloading.
  for (const threadId of store.allToReload()) void reloadAgent(threadId);
  bb.events.on("thread.deleted", async ({ thread }) => {
    const files = store.forget(thread.id);
    await images.drop(files);
  });
}
