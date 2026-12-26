// Which tools the agent of a thread has, and when its session restarts to get them.
import { makePluginAgentConfigurationContext } from "@get-bb/plugin-sdk/testing";
import { describe, expect, it, vi } from "vitest";
import { type CanvasHost, host, T } from "./fixture";

describe("canvas mode", () => {
  const toolsOf = async (h: CanvasHost, threadId = T) => (await h.harness.behavior.resolveAgentConfiguration(makePluginAgentConfigurationContext({ thread: { id: threadId } }))).tools.map((t) => t.name);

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
      const h = await host({ stop: () => new Promise((done) => { finish = done; }) });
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
