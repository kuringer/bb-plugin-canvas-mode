// The whole server.ts on bb's fake plugin host.

import type { MessageDispatchHookContext } from "@get-bb/plugin-sdk";
import { createFakePluginHost, makeMessageDispatchHookContext, makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import plugin from "../server";
import type { Artifact, Snapshot } from "../shared/model";

export const T = "thr_test";
export const PNG = Buffer.from("89504e470d0a1a0a", "hex");
export async function canvasHost(opts: { status?: "idle" | "active"; files?: Record<string, Buffer>; stop?(): Promise<unknown> } = {}) {
  const state: { status: "idle" | "active" | "error"; stopped: number } = { status: opts.status ?? "idle", stopped: 0 };
  const turns = { status: "completed", /** Place of the last ended turn in bb's events. */ seq: 0, queue: [] as { id: string }[], /** Places of the messages that asked for a turn. */ requests: [] as number[], /** Turns that ended, oldest first. */ ends: [] as { seq: number; createdAt: number }[], background: [] as { taskStatus: string }[], /** Events after the last ended turn, newest first. */ newer: [] as { type: string; createdAt: number }[], /** What bb wrote down, oldest first. */ log: [] as { type: string; createdAt: number; data: object }[], /** bb does not answer. */ silent: false };
  /** What bb knows about the threads. */
  const threads = new Map<string, { title: string | null; archivedAt?: number }>();
  const { bb, harness } = createFakePluginHost({
    pluginId: "canvas-mode",
    sdk: {
      threads: {
        get: async ({ threadId }: { threadId: string }) => makeThreadResponse({ id: threadId, status: state.status, environmentId: null }),
        events: { list: async ({ types, afterSeq, order, limit = 100 }: { types?: string[]; afterSeq?: number; order?: string; limit?: number }) => turns.silent ? Promise.reject(new Error("bb is starting")) : turns.log.length ? turns.log.filter((e) => types?.includes(e.type)).reverse().slice(0, limit) : types?.includes("client/turn/requested") ? turns.requests.filter((seq) => seq > (afterSeq ?? 0)).map((seq) => ({ type: "client/turn/requested", seq })) : order === "asc" ? turns.ends.filter((e) => e.seq > (afterSeq ?? 0)).slice(0, limit) : (afterSeq !== undefined && turns.seq <= afterSeq ? [] : [...turns.newer, { type: "turn/completed", seq: turns.seq, createdAt: 0, data: { status: turns.status } }].slice(0, limit)) },
        list: async ({ threadIds = [], includeHidden, limit }: { threadIds?: string[]; includeHidden?: boolean; limit: number }) => {
          if (turns.silent) throw new Error("bb is starting");
          if (threadIds.length > 200 || !includeHidden) throw new Error("wrong question");
          return threadIds.flatMap((id) => { const t = threads.get(id); return t ? [makeThreadResponse({ id, ...t })] : []; }).slice(0, limit);
        },
        experimental_backgroundTasks: { list: async () => ({ backgroundTasks: turns.background }) },
        queuedMessages: { list: async () => turns.queue },
        stop: async () => {
          state.stopped++;
          return (await opts.stop?.()) ?? { ok: true, status: "idle" };
        },
      },
      files: {
        read: async ({ path }: { path: string }) => {
          const bytes = opts.files?.[path];
          if (!bytes) throw new Error(`no file ${path}`);
          return { content: bytes.toString("base64"), contentEncoding: "base64" };
        },
      },
    } as never,
  });
  await plugin(bb);
  let current = harness;
  const rpc = async <R>(method: string, input: Record<string, unknown> = {}) => (await current.behavior.callRpc(method, { threadId: T, ...input })) as R;
  const tool = async (name: string, input: Record<string, unknown>, threadId = T, signal?: AbortSignal) => {
    const r = await current.behavior.callAgentTool(name, input, { threadId, ...(signal ? { signal } : {}) });
    if (typeof r === "string") return { text: r, error: false };
    const { content, isError } = r as { content: { text?: string }[]; isError?: boolean };
    return { text: content.map((c) => c.text ?? "").join("\n"), error: isError === true };
  };
  const canvas = () => rpc<Snapshot>("canvas");
  const compose = (selected: string[] = [], folder: string | null = null) =>
    rpc<{ text: string; version: number; comments: number[] }>("compose", { selected, folder });
  const idle = (threadId = T) => current.behavior.emitThreadEvent("thread.idle", { thread: makeThreadResponse({ id: threadId }), lastAssistantText: null });
  const only = async (): Promise<Artifact> => {
    const [a] = (await canvas()).artifacts;
    if (!a) throw new Error("empty canvas");
    return a;
  };
  /** bb asks before every message it hands to the agent. */
  const dispatch = async (attempt: "start-turn" | "join-turn" = "start-turn", threadId = T, first?: MessageDispatchHookContext["input"]["blocks"][number]) =>
    current.inspection.registrations.hooks["message.dispatch"]?.(makeMessageDispatchHookContext({ thread: { id: threadId, status: first ? "pending" : "idle" }, attempt, ...(first && { input: { blocks: [first], text: "" } }) }));
  /** The plugin again over the same data, as after `bb plugin reload`. */
  const reload = async () => {
    current = (await current.lifecycle.reload(plugin)).harness;
  };
  const rows = (sql: string) => bb.storage.database().prepare(sql).all();
  return { rows, threads, db: bb.storage.database(), dir: () => bb.storage.experimental_directory(), dispatch, turns, get harness() { return current; }, state, rpc, tool, canvas, compose, idle, only, reload };
}
export type CanvasHost = Awaited<ReturnType<typeof canvasHost>>;
