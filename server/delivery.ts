// Match canvas receipts to bb queue events and turn outcomes, even when they arrive out of order.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { commentLine } from "./message";
import type { Store } from "./store";

type Receipt = { threadId: string; version: number; comments?: number[]; selected: string[]; queueId?: string; sequence?: number };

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
  const started = Date.now();
  /** Makes up for the events the plugin missed while it was loading. Without an answer from bb nothing changes. */
  async function reconcile(threadId: string) {
    await findQueued(threadId);
    await settle(threadId);
  }
  async function findQueued(threadId: string) {
    const queued = () => store.pending(threadId).filter((c) => c.state === "queued");
    // Asked before bb: a message queued meanwhile is not missing.
    const ids = new Set(queued().map((c) => c.queue_id));
    if (!ids.size) return;
    const live = await bb.sdk.threads.queuedMessages.list({ threadId }).catch(() => null);
    if (!live) return;
    const gone = [...ids].filter((id) => !live.some((entry) => entry.id === id));
    if (!gone.length) return;
    const requests = await bb.sdk.threads.events.list({ threadId, types: ["client/turn/requested"], order: "desc", limit: 100 }).catch(() => null);
    if (!requests) return;
    for (const id of gone) {
      const pins = queued().filter((c) => c.queue_id === id);
      const [first] = pins;
      if (!first || !id) continue;
      // bb does not say which queued message a request came from. The numbers and words of all its comments do.
      const request = requests.find((e) => {
        if (e.type !== "client/turn/requested" || e.createdAt < first.sent_at) return false;
        const words = e.data.input.map((part) => (part.type === "text" ? part.text : "")).join("\n");
        return pins.every((c) => words.includes(commentLine(c).trim()));
      });
      if (request) store.release(threadId, id, true, first.retry_of ?? undefined, request.createdAt);
      // Cancelled meanwhile, or claimed and about to dispatch. Only unlock the draft.
      else store.unlock(threadId, id);
    }
  }
  /** What was sent before this start. The turns of later messages end in front of the plugin. */
  async function settle(threadId: string) {
    const open = () => store.pending(threadId).filter((c) => c.state !== "queued" && c.sent_at <= started).map((c) => c.sent_at);
    if (!open().length) return;
    // First the status: a turn that ends between the 2 questions is then in the events.
    const thread = await bb.sdk.threads.get({ threadId }).catch(() => null);
    const ends = await bb.sdk.threads.events.list({ threadId, types: ["turn/completed", "system/thread/interrupted"], order: "desc", limit: 100 }).catch(() => null);
    if (!thread || !ends) return;
    for (const end of [...ends].reverse()) {
      if (!open().some((at) => at < end.createdAt)) continue;
      const success = end.type === "turn/completed" && end.data.status === "completed";
      store.settle(threadId, Math.min(end.createdAt - 1, started), success, thread.failedTurn?.turnRequestId);
    }
    // No end and nothing runs: the turn is lost, the comments are not.
    if ((thread.status === "idle" || thread.status === "error") && open().length) store.settle(threadId, started, false, thread.failedTurn?.turnRequestId);
  }
  /**
   * Whether the turn that got the message is over. bb's events decide: the plugin may have missed the end during its
   * reload, and any running turn can be a later one. Without an answer from bb it counts as over.
   */
  async function isOver(threadId: string, endedSince: boolean, sequence?: number) {
    if (sequence === undefined) return endedSince;
    const ends = await bb.sdk.threads.events.list({ threadId, types: ["turn/completed", "system/thread/interrupted"], afterSeq: sequence, limit: 1 }).catch(() => null);
    if (ends?.length !== 0) return true;
    if (!endedSince) return false;
    // A turn that failed before it started leaves no end in the events, and a later message may have started the next one.
    if (!["active", "starting", "pending"].includes((await bb.sdk.threads.get({ threadId })).status)) return true;
    const later = await bb.sdk.threads.events.list({ threadId, types: ["client/turn/requested"], afterSeq: sequence, limit: 1 }).catch(() => null);
    return later?.length !== 0;
  }
  return {
    reconcile,
    async receipt({ threadId, version, comments = [], selected, queueId, sequence }: Receipt) {
      if (queueId) {
        const k = key(threadId, queueId);
        const dispatched = early.get(k);
        early.delete(k);
        if (dispatched === undefined) {
          store.queue(threadId, queueId, version, selected, comments);
          // The row may be gone already: its event came before a plugin reload or with the archiving of the thread.
          return reconcile(threadId);
        }
        if (!dispatched) return;
      }
      const ended = store.ended(threadId);
      // A turn that ended after compose may be the one before this message or already its own. Without proof the
      // comments stay drafts, only the changes count as delivered.
      const late = await isOver(threadId, ended > version, sequence);
      store.markSent(threadId, version, late ? [] : selected, late ? [] : comments, ended);
    },
    async end(threadId: string, failed: boolean, request?: string) {
      // Freeze the evidence before the first await: the next dispatch may already be starting.
      const at = Date.now(), seq = store.finishTurn(threadId, failed, request);
      if (seq === undefined) return;
      const events = await bb.sdk.threads.events.list({
        threadId, types: ["turn/completed", "turn/started", "system/thread/interrupted"], order: "desc", limit: 20,
      }).catch(() => []);
      // The next turn may have started since: only what came before this end says how it went.
      const last = events.find((e) => e.createdAt <= at);
      store.confirm(threadId, seq, last?.type === "turn/completed" && last.data.status === "completed");
    },
  };
}
