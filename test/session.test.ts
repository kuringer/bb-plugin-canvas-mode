// Which tools the agent of a thread has, and when its session restarts to get them.
import { makeMessageDispatchHookContext, makePluginAgentConfigurationContext } from "@get-bb/plugin-sdk/testing";
import { describe, expect, it, vi } from "vitest";
import { type CanvasHost, draft, host, T } from "./fixture";

describe("canvas mode", () => {
  const sessionOf = (h: CanvasHost, threadId = T) => h.harness.behavior.resolveAgentConfiguration(makePluginAgentConfigurationContext({ thread: { id: threadId } }));
  const toolsOf = async (h: CanvasHost, threadId = T) => (await sessionOf(h, threadId)).tools.map((t) => t.name);

  const CHAT = ["canvas_mode_create", "canvas_mode_move", "canvas_mode_link"];

  it("a look at an empty canvas changes nothing; the first message or note gives the thread all tools", async () => {
    const h = await host();
    await h.rpc("open");
    expect(await toolsOf(h)).toEqual(CHAT);
    await h.compose();
    expect(await toolsOf(h)).toHaveLength(7);
    expect(await toolsOf(h)).toContain("canvas_mode_reply");
    expect(await toolsOf(h, "thr_other")).toEqual(CHAT);
    await h.rpc("addNote", { threadId: "thr_other", text: "a", x: 0, y: 0 });
    expect(await toolsOf(h, "thr_other")).toHaveLength(7);
  });

  it("asked in the chat of a thread whose canvas nobody opened, the agent makes cards at once and gets all tools with the next message", async () => {
    const h = await host({ status: "active" });
    const made = await h.tool("canvas_mode_create", { name: "How it works", text: "# 1" });
    expect(made).toMatchObject({ error: false });
    await h.tool("canvas_mode_create", { name: "Next", text: "# 2" });
    const [a, b] = (await h.canvas()).artifacts;
    expect(await h.tool("canvas_mode_link", { items: [{ from: a?.id, to: b?.id }] })).toMatchObject({ error: false });
    // The chat shows them under the reply of the running turn.
    expect(await h.rpc("turns")).toMatchObject([{ until: null, cards: [{ isNew: true }, { isNew: true }] }]);
    expect(h.state.stopped).toBe(0);
    h.state.status = "idle";
    await h.dispatch();
    expect(h.state.stopped).toBe(1);
    expect(await toolsOf(h)).toHaveLength(7);
    await h.tool("canvas_mode_create", { name: "Later", text: "# 3" });
    await h.dispatch();
    expect(h.state.stopped).toBe(1);
  });

  it("a side chat gets no tools", async () => {
    const h = await host();
    const { tools } = await h.harness.behavior.resolveAgentConfiguration(makePluginAgentConfigurationContext({ thread: { id: T }, origin: { kind: "fork", pluginId: "side-chat" } }));
    expect(tools).toEqual([]);
    await h.compose();
    await h.harness.inspection.registrations.hooks["message.dispatch"]?.(makeMessageDispatchHookContext({ thread: { id: T, originKind: "fork", originPluginId: "side-chat" }, attempt: "start-turn" }));
    expect(h.state.stopped).toBe(0);
  });

  it("a session with the few tools reads nothing that is not true for it", async () => {
    const h = await host();
    await h.rpc("group", { ids: [], x: 0, y: 0 });
    const { instructions } = await sessionOf(h);
    expect(instructions).not.toContain("empty");
    const refusals = () => Promise.all([
      h.tool("canvas_mode_move", { items: [{ id: "old", x: 1, y: 1 }] }),
      h.tool("canvas_mode_create", { name: "a", text: "b", in: "old" }),
      h.tool("canvas_mode_link", { items: [{ from: "old", to: "older" }] }),
    ]);
    for (const { error, text } of await refusals()) expect([error, text]).toEqual([true, expect.not.stringContaining("canvas_mode_")]);
    await h.tool("canvas_mode_create", { name: "a", text: "b" });
    // A dev server keeps the session as it is, and the user may already comment.
    h.turns.background = [{ taskStatus: "running" }];
    await h.rpc("putComment", { draft: draft((await h.canvas()).artifacts.find((a) => a.kind === "text")?.id ?? "") });
    expect((await h.compose()).text).toContain("canvas_mode_reply");
    await h.dispatch();
    expect(h.state.stopped).toBe(0);
    expect(instructions).toContain("a task in the background keeps this session from restarting");
    for (const { text } of await refusals()) expect(text).not.toContain("canvas_mode_");
    h.turns.background = [];
    await h.dispatch();
    for (const { text } of await refusals()) expect(text).toContain("call canvas_mode_read");
  });

  it("a stop the machine did not confirm is asked for again", async () => {
    let status = "stopping";
    const h = await host({ stop: async () => ({ status }) });
    await h.compose();
    await h.dispatch();
    status = "idle";
    await h.dispatch();
    await h.dispatch();
    expect(h.state.stopped).toBe(2);
  });

  it("the agent session restarts once, right before the first turn of the canvas and at no other time", async () => {
    const h = await host();
    await h.dispatch();
    await h.rpc("open");
    await h.compose();
    await h.reload();
    await h.rpc("open");
    await h.idle();
    expect(h.state.stopped).toBe(0);
    expect(await h.dispatch("start-turn", "thr_other")).toEqual({ action: "proceed" });
    expect(await h.dispatch()).toEqual({ action: "proceed" });
    expect(h.state.stopped).toBe(1);
    await h.dispatch();
    expect(h.state.stopped).toBe(1);
  });

  it("neither a running turn nor a background task is stopped, the session restarts at the next chance", async () => {
    const h = await host({ status: "active" });
    await h.compose();
    await h.dispatch("join-turn");
    await h.dispatch();
    h.state.status = "error";
    h.turns.background = [{ taskStatus: "running" }];
    expect(await h.dispatch()).toEqual({ action: "proceed" });
    expect(h.state.stopped).toBe(0);
    h.turns.background = [{ taskStatus: "completed" }];
    await h.dispatch();
    expect(h.state.stopped).toBe(1);
  });

  it("a slow stop refuses messages until it ends, so none waits in the queue for Send now; it is sent only once", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    try {
      let finish = () => {};
      const h = await host({ stop: () => new Promise<void>((done) => { finish = done; }) });
      await h.compose();
      for (const _ of [1, 2]) {
        const answer = h.dispatch();
        await vi.waitFor(() => expect(h.state.stopped).toBe(1));
        await vi.advanceTimersByTimeAsync(9000);
        expect(await answer).toMatchObject({ action: "reject", message: expect.not.stringMatching(/tool/i) });
      }
      const last = h.dispatch();
      finish();
      expect(await last).toEqual({ action: "proceed" });
      await h.dispatch();
      expect(h.state.stopped).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
