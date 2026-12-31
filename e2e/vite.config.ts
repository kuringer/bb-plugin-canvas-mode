// Dev server for the e2e harness: the canvas page against the plugin's real server.ts on bb's fake host.
// The test plays the agent through /api/tool, so a spec covers page -> server -> agent tool -> page.
import type { Readable } from "node:stream";
import { buffer, text } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { makeQueueEntry, makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import { defineConfig, type Plugin } from "vite";
import { type CanvasHost, canvasHost } from "../test/host";

type Call = { threadId: string; input?: Record<string, unknown>; request?: unknown };

export async function readBody(req: Readable): Promise<Call> {
  return JSON.parse((await text(req)) || "{}") as Call;
}

function api(): Plugin {
  const sent = new Map<string, unknown[]>();
  const busy = new Set<string>();
  let probes = 0;
  const routes: Record<string, (host: CanvasHost, name: string, call: Call) => Promise<unknown>> = {
    rpc: (host, name, call) => host.rpc(name, { ...call.input, threadId: call.threadId }),
    tool: (host, name, call) => host.tool(name, call.input ?? {}, call.threadId),
    send: async (_, __, { threadId, request }) => {
      sent.set(threadId, [...(sent.get(threadId) ?? []), request]);
      busy.add(threadId);
      return { delivery: "sent", messageSequence: 1 };
    },
    thread: async (host, _, { threadId, input }) => {
      const { title, archived } = input as { title: string; archived?: boolean };
      host.threads.set(threadId, { title, ...(archived && { archivedAt: 1 }) });
      return null;
    },
    // Stands for bb's API: only the server knows whether a request came, the page sees a CORS error either way.
    probe: async () => ({ probes: ++probes }),
    queue: async (host, id, { threadId }) => {
      host.turns.queue.push({ id });
      return { delivery: "queued", queuedMessage: { id, threadId } };
    },
    cancel: async (host, id, { threadId }) => {
      host.turns.queue = host.turns.queue.filter((q) => q.id !== id);
      await host.harness.behavior.emitThreadEvent("message.cancelled", { entry: makeQueueEntry({ threadId, id }) });
      return null;
    },
    idle: async (host, _, { threadId }) => {
      busy.delete(threadId);
      await host.harness.behavior.emitThreadEvent("thread.idle", { thread: makeThreadResponse({ id: threadId }), lastAssistantText: null });
      return null;
    },
    state: async (host, _, { threadId }) => {
      const { version, working } = await host.rpc<{ version: number; working: string[] }>("canvas", { threadId });
      return { signal: `${version} ${working.join()}`, busy: busy.has(threadId), sent: sent.get(threadId) ?? [] };
    },
  };
  return {
    name: "canvas-mode-api",
    async configureServer(server) {
      const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
      const host = await canvasHost({ files: { "/tmp/test.png": png } });
      server.middlewares.use("/api", async (req, res) => {
        const [, route = "", name = ""] = (req.url ?? "").split("/");
        if (route === "media") {
          const { range } = req.headers;
          const file = await host.harness.behavior.fetchHttp("GET", `/media?f=${name}`, range ? { headers: { range } } : {});
          res.statusCode = file.status;
          file.headers.forEach((value, key) => { res.setHeader(key, value); });
          res.end(Buffer.from(await file.arrayBuffer()));
          return;
        }
        if (route.startsWith("upload?")) {
          const done = await host.harness.behavior.fetchHttp("POST", `/${route}`, { body: new Uint8Array(await buffer(req)), headers: { "content-type": req.headers["content-type"] ?? "" } });
          res.statusCode = done.status;
          res.end(await done.text());
          return;
        }
        res.setHeader("content-type", "application/json");
        try {
          const run = routes[route];
          if (!run) throw new Error(`no route ${route}`);
          res.end(JSON.stringify(await run(host, name, await readBody(req))));
        } catch (e) {
          res.statusCode = 500;
          res.end(JSON.stringify({ message: e instanceof Error ? e.message : String(e) }));
        }
      });
    },
  };
}

export default defineConfig({
  root: fileURLToPath(new URL("./harness", import.meta.url)),
  plugins: [api()],
  server: { strictPort: true, fs: { allow: [fileURLToPath(new URL("../", import.meta.url))] } },
  logLevel: "warn",
});
