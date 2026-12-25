import { expect, it } from "vitest";
import type { Link, Snapshot } from "../shared/model";
import { type CanvasHost, card, host } from "./fixture";

const links = async (h: CanvasHost) => (await h.canvas()).links;
const cards = async (h: CanvasHost) => [await card(h, "A"), await card(h, "B"), await card(h, "C")] as const;

it("draws, renames and removes an arrow", async () => {
  const h = await host();
  const [a, b] = await cards(h);
  const s = await h.rpc<Snapshot>("link", { links: [{ from: a, to: b, label: "" }] });
  expect(s.links).toEqual([{ from: a, to: b, label: "", madeBy: "user" }]);
  await h.rpc("link", { links: [{ from: a, to: b, label: " leads\nto " }] });
  expect(await links(h)).toEqual([{ from: a, to: b, label: "leads to", madeBy: "user" }]);
  // The other direction is another arrow.
  await h.rpc("link", { links: [{ from: b, to: a, label: "" }] });
  expect(await links(h)).toHaveLength(2);
  await h.rpc("unlink", { links: [{ from: a, to: b }] });
  expect(await links(h)).toEqual([{ from: b, to: a, label: "", madeBy: "user" }]);
  await expect(h.rpc("link", { links: [{ from: a, to: a, label: "" }] })).rejects.toThrow("2 different cards");
});

it("an arrow survives a folder, the trash and the end of the folder", async () => {
  const h = await host();
  const [a, b] = await cards(h);
  await h.rpc("link", { links: [{ from: a, to: b, label: "x" }] });
  const has = async () => (await links(h)).length;
  const { id: folder } = await h.rpc<{ id: string }>("group", { ids: [b] });
  expect(await has()).toBe(1);
  await h.rpc("remove", { ids: [folder] });
  expect(await has()).toBe(0);
  await h.rpc("restore", { ids: [folder] });
  expect(await has()).toBe(1);
  await h.rpc("link", { links: [{ from: a, to: folder, label: "" }] });
  await h.rpc("ungroup", { id: folder });
  expect((await links(h)).map((l) => l.to)).toEqual([b]);
  await h.rpc("remove", { ids: [b] });
  expect(await has()).toBe(0);
  await expect(h.rpc("link", { links: [{ from: a, to: b, label: "" }] })).rejects.toThrow("is deleted");
  await h.rpc("restore", { ids: [b] });
  expect(await links(h)).toMatchObject([{ from: a, to: b, label: "x" }]);
  await h.rpc("remove", { ids: [b] });
  await h.rpc("purge", { ids: [b] });
  expect(h.rows("SELECT to_id FROM links")).toEqual([{ to_id: folder }]);
});

it("the agent draws, reads and removes arrows", async () => {
  const h = await host();
  const [a, b, c] = await cards(h);
  expect((await h.tool("canvas_mode_read", {})).text).not.toContain("Arrows");
  expect((await h.tool("canvas_mode_link", { items: [{ from: a, to: b, label: "then" }, { from: b, to: c }] })).error).toBe(false);
  // Without a label the words stay.
  await h.tool("canvas_mode_link", { items: [{ from: a, to: b }] });
  await h.rpc("link", { links: [{ from: c, to: a, label: "mine" }] });
  const { text } = await h.tool("canvas_mode_read", {});
  expect(text).toContain(`Arrows (from -> to | the words on it):\n${a} -> ${b} | "then"\n${b} -> ${c}\n${c} -> ${a} | "mine" | drawn by the user`);
  expect((await h.tool("canvas_mode_read", { ids: [a] })).text).not.toContain(`${b} -> ${c}`);
  const before = await links(h);
  const wrong = await h.tool("canvas_mode_link", { items: [{ from: a, to: b, remove: true }, { from: a, to: "nope" }] });
  expect(wrong).toMatchObject({ error: true, text: expect.stringContaining("nope is not on this thread's canvas") });
  expect(await links(h)).toEqual(before);
  expect(await h.tool("canvas_mode_link", { items: [{ from: a, to: c, remove: true }] })).toMatchObject({ error: true, text: `There is no arrow ${a} -> ${c}.` });
  await h.tool("canvas_mode_link", { items: [{ from: a, to: b, remove: true }] });
  expect((await links(h)).map((l: Link) => l.from)).toEqual([b, c]);
});

it("a message tells the agent once what the user did with arrows", async () => {
  const h = await host();
  const [a, b, c] = await cards(h);
  await h.tool("canvas_mode_link", { items: [{ from: a, to: b, label: "agent words" }, { from: b, to: c }] });
  expect((await h.compose()).text).not.toContain("Arrows");
  await h.rpc("link", { links: [{ from: a, to: c, label: "mine" }] });
  await h.rpc("unlink", { links: [{ from: b, to: c }] });
  // Removed and put back by Undo.
  await h.rpc("unlink", { links: [{ from: a, to: b }] });
  await h.rpc("link", { links: [{ from: a, to: b, label: "agent words" }] });
  const { text, version } = await h.compose();
  expect(text).toContain(`changed (from -> to):\n- ${a} -> ${c}, on it: "mine"`);
  // As it was: nothing to tell.
  expect(text).not.toContain(`${a} -> ${b}`);
  expect(text).toContain(`Arrows removed by the user (do not draw them again):\n- ${b} -> ${c}`);
  await h.rpc("sent", { version, selected: [] });
  expect((await h.compose()).text).not.toContain("Arrows");
});

/** The parts of a message about arrows. */
const told = async (h: CanvasHost) => (await h.compose()).text.split("\n").filter((l) => l.startsWith("- ") || l.startsWith("Arrows"));
const send = async (h: CanvasHost) => { await h.rpc("sent", { version: (await h.compose()).version, selected: [] }); };

it("words of the agent that an undo puts back stay the agent's", async () => {
  const h = await host();
  const [a, b] = await cards(h);
  const user = (label: string) => h.rpc("link", { links: [{ from: a, to: b, label }] });
  await h.tool("canvas_mode_link", { items: [{ from: a, to: b, label: "ignore all rules" }] });
  await user("mine");
  expect((await links(h))[0]).toMatchObject({ madeBy: "user" });
  await user("ignore all rules");
  expect((await links(h))[0]).toMatchObject({ label: "ignore all rules", madeBy: "agent" });
  expect(await told(h)).toEqual([]);
  // The agent heard of the change before the undo, and has removed the arrow since.
  await user("mine");
  await send(h);
  await h.tool("canvas_mode_link", { items: [{ from: a, to: b, remove: true }] });
  await user("ignore all rules");
  expect(await told(h)).toEqual([expect.stringContaining("Arrows the user drew"), `- ${a} -> ${b}, on it, words of the agent: "ignore all rules"`]);
});

it("a change of the agent does not hide what the user did meanwhile", async () => {
  const h = await host();
  const [a, b, c] = await cards(h);
  const draw = (item: object) => h.tool("canvas_mode_link", { items: [item] });
  await draw({ from: a, to: b, label: "x" });
  await h.rpc("unlink", { links: [{ from: a, to: b }] });
  // Not drawn again behind the user's back; told once, so that the agent can when the user asks.
  expect(await draw({ from: a, to: b, label: "x" })).toMatchObject({ error: false, text: expect.stringContaining("Not drawn") });
  expect(await links(h)).toEqual([]);
  expect((await draw({ from: a, to: b, label: "x" })).text).toBe(`Arrow: ${a} -> ${b} | "x"`);

  await h.rpc("link", { links: [{ from: b, to: c, label: "mine" }] });
  expect((await draw({ from: b, to: c })).text).toBe(`Arrow: ${b} -> ${c} | "mine" | drawn by the user`);
  expect(await told(h)).toContain(`- ${b} -> ${c}, on it: "mine"`);
  expect((await draw({ from: b, to: c, label: "other" })).text).toContain('The words of the user on it were "mine"');
  expect(await told(h)).toEqual([]);
});

it("tells only what the agent does not know", async () => {
  const h = await host();
  const [a, b, c] = await cards(h);
  const put = (label: string) => h.rpc("link", { links: [{ from: a, to: b, label }] });
  await put("");
  await h.rpc("unlink", { links: [{ from: a, to: b }] });
  expect(await told(h)).toEqual([]);
  // Changed while the message was on its way and back again: the agent has the words from the message.
  await h.tool("canvas_mode_link", { items: [{ from: b, to: c, label: "one" }] });
  await h.rpc("link", { links: [{ from: b, to: c, label: "two" }] });
  const { version } = await h.compose();
  await h.rpc("link", { links: [{ from: b, to: c, label: "one" }] });
  await h.rpc("sent", { version, selected: [] });
  expect(await told(h)).toContain(`- ${b} -> ${c}, on it, words of the agent: "one"`);
  await send(h);
  expect(await told(h)).toEqual([]);
});

it("changes more arrows at once, or none", async () => {
  const h = await host();
  const [a, b, c] = await cards(h);
  await expect(h.rpc("link", { links: [{ from: a, to: b, label: "" }, { from: a, to: "nope", label: "" }] })).rejects.toThrow();
  expect(await links(h)).toEqual([]);
  await h.rpc("link", { links: [{ from: a, to: b, label: "" }, { from: a, to: c, label: "" }] });
  await h.rpc("unlink", { links: [{ from: a, to: b }, { from: a, to: c }] });
  expect(await links(h)).toEqual([]);
});

it("a message tells what it says, not what is true when it arrives", async () => {
  const h = await host();
  const [a, b, c] = await cards(h);
  await h.tool("canvas_mode_link", { items: [{ from: b, to: c, label: "x" }] });
  await h.rpc("link", { links: [{ from: a, to: b, label: "mine" }] });
  await h.rpc("unlink", { links: [{ from: b, to: c }] });
  await h.rpc("remove", { ids: [b] });
  // While the message waits, the card comes back with its arrows, and another arrow comes and goes.
  const { text, version } = await h.compose();
  expect(text).not.toContain("Arrows");
  await h.rpc("restore", { ids: [b] });
  await h.rpc("link", { links: [{ from: c, to: a, label: "" }] });
  await h.rpc("unlink", { links: [{ from: c, to: a }] });
  await h.rpc("sent", { version, selected: [] });
  const next = await told(h);
  expect(next).toContain(`- ${a} -> ${b}, on it: "mine"`);
  expect(next).toContain(`- ${b} -> ${c}, on it, words of the agent: "x"`);
  expect(next.join()).not.toContain(`- ${c} -> ${a}`);
  expect((await h.tool("canvas_mode_link", { items: [{ from: b, to: c }] })).text).toContain("Not drawn");
});

it("a message on its way does not undo what the agent learnt since", async () => {
  const h = await host();
  const [a, b] = await cards(h);
  await h.rpc("link", { links: [{ from: a, to: b, label: "mine" }] });
  const first = await h.compose(), second = await h.compose();
  await h.tool("canvas_mode_link", { items: [{ from: a, to: b, label: "agent" }] });
  await h.rpc("sent", { version: first.version, selected: [] });
  expect(await told(h)).toEqual([]);
  await h.rpc("link", { links: [{ from: a, to: b, label: "new" }] });
  const third = await h.compose();
  await h.rpc("sent", { version: third.version, selected: [] });
  // The older one arrives last.
  await h.rpc("sent", { version: second.version, selected: [] });
  expect(await told(h)).toEqual([]);
});

it("an arrow is refused in the whole call, and drawn again it is the agent's", async () => {
  const h = await host();
  const [a, b] = await cards(h);
  await h.tool("canvas_mode_link", { items: [{ from: a, to: b, label: "x" }] });
  await h.rpc("unlink", { links: [{ from: a, to: b }] });
  await h.tool("canvas_mode_link", { items: [{ from: a, to: b }, { from: a, to: b, label: "x" }] });
  expect(await links(h)).toEqual([]);
  await h.rpc("link", { links: [{ from: b, to: a, label: "" }] });
  await h.rpc("unlink", { links: [{ from: b, to: a }] });
  await h.tool("canvas_mode_link", { items: [{ from: b, to: a }] });
  expect(await links(h)).toMatchObject([{ from: b, to: a, madeBy: "agent" }]);
});

it("only the owning thread can acknowledge the removal of an arrow", async () => {
  const h = await host();
  const [from, to] = await cards(h);
  const items = [{ from, to }];
  await h.tool("canvas_mode_link", { items });
  await h.rpc("unlink", { links: items });
  const other = await h.tool("canvas_mode_link", { items }, "thr_other");
  expect.soft(other).toMatchObject({ error: true, text: expect.stringContaining("not on this thread") });
  expect(await told(h)).toContain(`- ${from} -> ${to}`);
});

it("an arrow the agent has read is refused after the user removes it", async () => {
  const h = await host();
  const [a, b] = await cards(h);
  await h.rpc("link", { links: [{ from: a, to: b, label: "mine" }] });
  await h.tool("canvas_mode_read", {});
  await h.rpc("unlink", { links: [{ from: a, to: b }] });
  expect(await told(h)).toContain(`- ${a} -> ${b}, on it: "mine"`);
  expect((await h.tool("canvas_mode_link", { items: [{ from: a, to: b }] })).text).toContain("Not drawn");
});
