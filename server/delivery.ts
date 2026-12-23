import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { Store } from "./store";

type Receipt = { threadId: string; version: number; comments?: number[]; selected: string[]; queueId?: string };

export function delivery(bb: BbPluginApi, store: Store) {
  // A queued row can leave the queue before the browser gets its send response. Keep only the recent
  // outcomes for canvases, not message content. After restart reconcile persisted queue ids with bb.
  const early = new Map<string, boolean>();
  const key = (threadId: string, id: string) => JSON.stringify([threadId, id]);
  function release({ threadId, id }: { threadId: string; id: string }, dispatched: boolean, retryOf?: string) {
    if (store.release(threadId, id, dispatched, retryOf) || !store.enabled(threadId)) return;
    if (early.size >= 256) early.delete(early.keys().next().value ?? "");
    early.set(key(threadId, id), dispatched);
  }
  bb.events.on("message.queued", ({ entry }) => {
    if (entry.payload.kind === "retry") store.retry(entry.threadId, entry.id, entry.payload.retryOfTurnRequestId);
  });
  bb.events.on("message.dispatched", ({ entry }) => release(entry, true,
    entry.payload.kind === "retry" ? entry.payload.retryOfTurnRequestId : undefined));
  bb.events.on("message.cancelled", ({ entry }) => release(entry, false));
  bb.events.on("thread.archived", ({ thread }) => {
    for (const id of store.tracked(thread.id)) store.release(thread.id, id, false);
    store.finishTurn(thread.id, true);
  });
  return {
    async reconcile(threadId: string) {
      const queued = store.queued(threadId);
      if (!queued.length) return;
      const live = await bb.sdk.threads.queuedMessages.list({ threadId }).catch(() => null);
      if (!live) return;
      // Missing: cancelled while bb was down, or claimed and about to dispatch. Only unlock the draft.
      for (const id of queued) if (!live.some((entry) => entry.id === id)) store.unlock(threadId, id);
    },
    async receipt({ threadId, version, comments = [], selected, queueId }: Receipt) {
      if (queueId) {
        const k = key(threadId, queueId);
        const dispatched = early.get(k);
        early.delete(k);
        if (dispatched === undefined) return store.queue(threadId, queueId, version, selected, comments);
        if (!dispatched) return;
      }
      const ended = store.ended(threadId);
      if (ended > version) {
        // Distinguish the previous idle racing send from a receipt arriving after its own fast turn.
        const thread = await bb.sdk.threads.get({ threadId });
        if (!["active", "starting", "pending"].includes(thread.status)) return;
      }
      store.markSent(threadId, version, selected, comments, ended);
    },
    async end(threadId: string, failed: boolean, request?: string) {
      // Freeze the evidence before the first await: the next dispatch may already be starting.
      const seq = store.finishTurn(threadId, failed, request);
      if (seq === undefined) return;
      const [last] = await bb.sdk.threads.events.list({
        threadId, types: ["turn/completed", "turn/started", "system/thread/interrupted"], order: "desc", limit: 1,
      }).catch(() => []);
      store.confirm(threadId, seq, last?.type === "turn/completed" && last.data.status === "completed");
    },
  };
}
