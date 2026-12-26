// What is new for the user: only what the agent did after they last looked.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Artifact, News } from "../shared/model";
import { canvasHost, T } from "./host";

type All = Record<string, News>;
let host: Awaited<ReturnType<typeof canvasHost>>;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: 1000 });
  host = await canvasHost();
});
afterEach(() => vi.useRealTimers());

const later = (ms = 1000) => vi.setSystemTime(Date.now() + ms);
const make = async (name: string) => {
  later();
  await host.tool("canvas_mode_create", { name, text: name });
  return (await host.canvas()).artifacts.find((a) => a.title === name) as Artifact;
};
const look = async (seen?: { id: string; at: number }[]) => {
  later();
  return host.rpc<All>("news", seen && { seen });
};
const states = (all: All) => Object.values(all).map((n) => n.state);

it("the first look at a canvas makes its cards seen, a card made after it is new until the user sees it", async () => {
  await make("Old");
  expect(states(await look())).toEqual(["seen"]);
  const card = await make("Fresh");
  const all = await look();
  expect(states(all)).toEqual(["seen", "new"]);
  expect(all[card.id]?.at).toBe(4000);
  expect(states(await look([{ id: card.id, at: 4000 }]))).toEqual(["seen", "seen"]);
  await host.reload();
  expect(states(await look())).toEqual(["seen", "seen"]);
});

it("a change of the agent is news, also when it comes on the way of the answer that the card was seen", async () => {
  await look();
  const card = await make("Card");
  const { at } = (await look())[card.id] as News;
  later();
  await host.tool("canvas_mode_update", { id: card.id, rev: 1, text: "Better" });
  expect(states(await look([{ id: card.id, at }]))).toEqual(["changed"]);
  const now = (await look())[card.id] as News;
  expect(states(await look([{ id: card.id, at: now.at }]))).toEqual(["seen"]);
  // An older answer does not take it back.
  expect(states(await look([{ id: card.id, at }]))).toEqual(["seen"]);
});

it("what the user does is no news for them", async () => {
  await look();
  const card = await make("Card");
  await look([{ id: card.id, at: Date.now() }]);
  const note = await host.rpc<Artifact>("addNote", { text: "Mine", x: 0, y: 0 });
  const { id } = await host.rpc<{ id: string }>("group", { ids: [card.id] });
  await host.rpc("rename", { id, title: "Other" });
  await host.rpc("saveNote", { id: note.id, baseRev: 1, text: "Mine too" });
  expect(new Set(states(await look()))).toEqual(new Set(["seen"]));
  later();
  const { rev } = (await host.canvas()).artifacts.find((a) => a.id === note.id) as Artifact;
  await host.tool("canvas_mode_update", { id: note.id, rev, note: "From the agent" });
  expect((await look())[note.id]?.state).toBe("changed");
});

it("a card back from the trash is as new as it was, and a deleted thread leaves nothing", async () => {
  await look();
  const card = await make("Card");
  await host.rpc("remove", { ids: [card.id] });
  expect(await look()).toEqual({});
  await host.rpc("restore", { ids: [card.id] });
  expect(states(await look([{ id: card.id, at: Date.now() }]))).toEqual(["seen"]);
  await host.harness.behavior.emitThreadEvent("thread.deleted", { thread: { id: T } } as never);
  expect(host.rows("SELECT * FROM seen")).toEqual([]);
});
