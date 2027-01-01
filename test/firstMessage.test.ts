import { makeMessageDispatchHookContext } from "@get-bb/plugin-sdk/testing";
import { expect, it } from "vitest";
import type { Listed, Shareable } from "../shared/model";
import { card, host, T } from "./fixture";
import { line, make, NEW, names, see, share, THIRD } from "./sharing";

const say = (text: string, visibility?: "agent-only") => ({ type: "text" as const, text, mentions: [], ...(visibility ? { visibility } : {}) });

it("the first message brings the canvas: by the pill, or by a line of its own", async () => {
  const h = await host();
  await card(h, "Plan");
  await h.dispatch("start-turn", NEW, { type: "text", text: "@Duna go on", mentions: [{ start: 0, end: 5, resource: { kind: "plugin", pluginId: "canvas-mode", itemId: `canvas:${T}`, label: "Duna" } }] });
  await h.dispatch("start-turn", THIRD, line(`Go on.\n@canvas:${T}\nThanks`));
  expect((await see(h, T)).others).toEqual([NEW, THIRD]);
  // Its session has not started yet, it needs no restart.
  expect(h.state.stopped).toBe(0);
  expect(h.rows(`SELECT enabled, reload FROM canvases WHERE thread_id IN ('${NEW}', '${THIRD}')`)).toEqual([{ enabled: 1, reload: 0 }, { enabled: 1, reload: 0 }]);
  // The same message once more, as from the queue.
  await h.dispatch("start-turn", THIRD, line(`@canvas:${T}`));
  expect(await names(h, T)).toEqual(["Plan"]);
});

it("shares nothing for a later message, words in a sentence, an empty canvas or an unknown thread, and the message still goes", async () => {
  const h = await host();
  await card(h, "Plan");
  expect(await h.dispatch("start-turn", NEW, line(`what does @canvas:${T} do?`))).toEqual({ action: "proceed" });
  expect(await h.dispatch("start-turn", NEW, line("@canvas:thr_nothing"))).toEqual({ action: "proceed" });
  expect(await h.dispatch("start-turn", T, line(`@canvas:${T}`))).toEqual({ action: "proceed" });
  expect(await see(h, T)).not.toHaveProperty("others");
  await expect(share(h, NEW, THIRD)).rejects.toThrow("nothing on that canvas");
});

it("lists a shared canvas once, by the thread the work goes on in, and offers the others", async () => {
  const h = await host();
  h.threads.set(T, { title: "Duna", archivedAt: 5 });
  h.threads.set(NEW, { title: "Duna 2" });
  h.threads.set(THIRD, { title: "Shop" });
  await card(h, "Plan");
  await make(h, THIRD, "Cart");
  h.db.prepare("UPDATE canvases SET changed_at = iif(thread_id = ?, 1, 2)").run(T);
  const offers = () => h.rpc<Shareable[]>("shareable", { threadId: NEW });
  h.turns.log.push({ type: "client/turn/requested", createdAt: 1, data: { input: [{ type: "text", text: `go on from @thread:${T}` }] } } as never);
  expect(await offers()).toEqual([
    { threadId: T, canvas: T, title: "Duna", archived: true, cards: 1, mentioned: true },
    { threadId: THIRD, canvas: THIRD, title: "Shop", archived: false, cards: 1, mentioned: false },
  ]);
  await share(h);
  expect((await h.rpc<Listed[]>("list")).map(({ threadId, title, also, archived }) => ({ threadId, title, also, archived }))).toEqual([
    // A thread without cards changes nothing on the canvas, so the order stays.
    { threadId: THIRD, title: "Shop", also: undefined, archived: false },
    { threadId: NEW, title: "Duna 2", also: ["Duna"], archived: false },
  ]);
  expect((await offers()).map((o) => o.threadId)).toEqual([THIRD]);
});

it("the agent hears that the canvas is shared, and a running session restarts for it", async () => {
  const h = await host();
  await card(h, "Plan");
  await make(h, NEW, "Map");
  await h.dispatch("start-turn", NEW);
  expect(h.state.stopped).toBe(1);
  await share(h);
  await h.dispatch("start-turn", NEW);
  expect(h.state.stopped).toBe(2);
});

it("an example in a block of code, a quote, a text for the agent only and a side chat share nothing", async () => {
  const h = await host();
  await make(h, T, "Plan");
  const hook = h.harness.inspection.registrations.hooks["message.dispatch"];
  const pill = { start: 0, end: 6, resource: { kind: "plugin" as const, pluginId: "canvas-mode", itemId: `canvas:${T}`, label: "Canvas" } };
  const start = (id: string, blocks: object[], thread = {}) => hook?.(makeMessageDispatchHookContext({ thread: { id, status: "pending", ...thread }, attempt: "start-turn", initiator: "user", input: { blocks: blocks as never } }));
  await start("thr_code", [say(`Look:\n\n\`\`\`text\n@canvas:${T}\n\`\`\`\nThanks`)]);
  await start("thr_open", [say(`Look:\n~~~\n@canvas:${T}`)]);
  await start("thr_marks", [say(`\`\`\`\n\`\`\` not the end\n@canvas:${T}\n\`\`\``)]);
  await start("thr_mixed", [say(`\`\`\`\n\`\`\`~\n@canvas:${T}\n\`\`\``)]);
  await start("thr_quote", [say(`> @canvas:${T}`)]);
  await start("thr_hidden", [say("Hello"), { ...say("Canvas", "agent-only"), mentions: [pill] }, say(`@canvas:${T}`, "agent-only")]);
  await start("thr_side", [say(`@canvas:${T}`)], { originPluginId: "side-chat" });
  expect((await see(h, T)).others).toBeUndefined();
  await start("thr_after", [say(`\`\`\`\ncode\n\`\`\`\n@canvas:${T}`)]);
  expect((await see(h, T)).others).toEqual(["thr_after"]);
});
