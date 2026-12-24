import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { Artifact, Turn } from "../shared/model";
import { type CanvasHost, host } from "./fixture";

async function start() {
  vi.useFakeTimers({ toFake: ["Date"], now: 1000 });
  onTestFinished(() => void vi.useRealTimers());
  const h = await host();
  const { ends } = h.turns;
  return {
    h,
    at: (ms: number) => vi.setSystemTime(ms),
    end: () => void ends.push({ seq: (ends.length + 1) * 10, createdAt: Date.now() }),
    turns: async () => (await h.rpc<Turn[]>("turns")).map((t) => ({ ...t, cards: t.cards.map((c) => `${c.title}${c.isNew ? " new" : ""}`) })),
  };
}
const make = async (h: CanvasHost, name: string) => {
  const { text } = await h.tool("canvas_mode_create", { name, text: name });
  return /Created: (\w+)/.exec(text)?.[1] ?? "";
};

describe("cards of a turn in the chat", () => {
  it("each turn has the cards it made or changed, a card made and changed in it is new", async () => {
    const { h, at, end, turns } = await start();
    const a = await make(h, "A");
    await h.tool("canvas_mode_update", { id: a, rev: 1, text: "A2" });
    at(2000); end();
    at(3000); end();
    at(4000);
    await make(h, "B");
    at(4001);
    await h.tool("canvas_mode_update", { id: a, rev: 2, text: "A3" });
    expect(await turns()).toEqual([
      { after: 0, until: 10, cards: ["A new"] },
      { after: 20, until: null, cards: ["B new", "A"] },
    ]);
    at(5000); end();
    expect((await turns())[1]).toMatchObject({ after: 20, until: 30 });
  });

  it("a rename, a note of the user and a deleted card are not in it", async () => {
    const { h, at, end, turns } = await start();
    const a = await make(h, "A");
    const b = await make(h, "B");
    at(2000); end();
    at(3000);
    await h.tool("canvas_mode_update", { id: a, rev: 1, name: "Renamed" });
    await h.rpc("addNote", { text: "mine", x: 0, y: 0, parent: null });
    await h.rpc("remove", { ids: [b] });
    expect(await turns()).toEqual([{ after: 0, until: 10, cards: ["Renamed new"] }]);
  });

  it("reads more ended turns than fit one page of bb, and a thread without a canvas reads none", async () => {
    const { h, at, end, turns } = await start();
    for (let i = 0; i < 230; i++) { at(1000 + i); end(); }
    expect(await turns()).toEqual([]);
    at(5000);
    await make(h, "Late");
    expect(await turns()).toEqual([{ after: 2300, until: null, cards: ["Late new"] }]);
  });

  it("gives the content only of the cards it is asked for", async () => {
    const { h } = await start();
    const a = await make(h, "A");
    await make(h, "B");
    expect((await h.rpc<Artifact[]>("cards", { cards: [{ id: a, rev: 1 }, { id: "gone", rev: 1 }] })).map((c) => c.content)).toEqual(["A"]);
  });
});
