// The whole server.ts on bb's fake plugin host.
import { createFakePluginHost, makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import plugin from "../server";
import type { Artifact, Snapshot } from "../shared/model";

export const T = "thr_test";
export async function canvasHost(opts: { status?: "idle" | "active"; files?: Record<string, Buffer> } = {}) {
  const state: { status: "idle" | "active" | "error"; stopped: number } = { status: opts.status ?? "idle", stopped: 0 };
  const turns = { status: "completed", queue: [] as { id: string }[] };
  const { bb, harness } = createFakePluginHost({
    pluginId: "canvas-mode",
    sdk: {
      threads: {
        get: async ({ threadId }: { threadId: string }) => makeThreadResponse({ id: threadId, status: state.status, environmentId: null }),
        events: { list: async () => [{ type: "turn/completed", data: { status: turns.status } }] },
        queuedMessages: { list: async () => turns.queue },
        stop: async () => {
          state.stopped++;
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
  const only = async (): Promise<Artifact> => {
    const [a] = (await canvas()).artifacts;
    if (!a) throw new Error("empty canvas");
    return a;
  };
  /** The plugin again over the same data, as after `bb plugin reload`. */
  const reload = async () => {
    current = (await current.lifecycle.reload(plugin)).harness;
  };
  return { turns, get harness() { return current; }, state, rpc, tool, canvas, only, reload };
}
export type CanvasHost = Awaited<ReturnType<typeof canvasHost>>;
