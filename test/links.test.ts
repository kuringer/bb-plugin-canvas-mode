import { expect, it } from "vitest";
import type { Link, Snapshot } from "../shared/model";
import { type CanvasHost, host } from "./fixture";

const card = async (h: CanvasHost, name: string) => /Created: (\w+)/.exec((await h.tool("canvas_mode_create", { name, text: name })).text)?.[1] ?? "";
const links = async (h: CanvasHost) => (await h.canvas()).links;
const cards = async (h: CanvasHost) => [await card(h, "A"), await card(h, "B"), await card(h, "C")] as const;

it("draws, renames and removes an arrow", async () => {
  const h = await host();
  const [a, b] = await cards(h);
  const s = await h.rpc<Snapshot>("link", { from: a, to: b, label: "" });
  expect(s.links).toEqual([{ from: a, to: b, label: "", madeBy: "user" }]);
  await h.rpc("link", { from: a, to: b, label: " leads\nto " });
  expect(await links(h)).toEqual([{ from: a, to: b, label: "leads to", madeBy: "user" }]);
  // The other direction is another arrow.
  await h.rpc("link", { from: b, to: a, label: "" });
  expect(await links(h)).toHaveLength(2);
  await h.rpc("unlink", { from: a, to: b });
  expect(await links(h)).toEqual([{ from: b, to: a, label: "", madeBy: "user" }]);
  await expect(h.rpc("link", { from: a, to: a, label: "" })).rejects.toThrow("2 different cards");
});

it("an arrow survives a folder, the trash and the end of the folder", async () => {
  const h = await host();
  const [a, b] = await cards(h);
  await h.rpc("link", { from: a, to: b, label: "x" });
  const has = async () => (await links(h)).length;
  const { id: folder } = await h.rpc<{ id: string }>("group", { ids: [b] });
  expect(await has()).toBe(1);
  await h.rpc("remove", { ids: [folder] });
  expect(await has()).toBe(0);
  await h.rpc("restore", { ids: [folder] });
  expect(await has()).toBe(1);
  await h.rpc("link", { from: a, to: folder, label: "" });
  await h.rpc("ungroup", { id: folder });
  expect((await links(h)).map((l) => l.to)).toEqual([b]);
  await h.rpc("remove", { ids: [b] });
  expect(await has()).toBe(0);
  await expect(h.rpc("link", { from: a, to: b, label: "" })).rejects.toThrow("is deleted");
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
  await h.rpc("link", { from: c, to: a, label: "mine" });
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
  await h.rpc("link", { from: a, to: c, label: "mine" });
  await h.rpc("unlink", { from: b, to: c });
  // Removed and put back by Undo.
  await h.rpc("unlink", { from: a, to: b });
  await h.rpc("link", { from: a, to: b, label: "agent words" });
  const { text, version } = await h.compose();
  expect(text).toContain(`changed (from -> to):\n- ${a} -> ${c}, on it: "mine"\n- ${a} -> ${b}, on it, words of the agent: "agent words"`);
  expect(text).toContain(`Arrows removed by the user (do not draw them again):\n- ${b} -> ${c}`);
  await h.rpc("sent", { version, selected: [] });
  expect((await h.compose()).text).not.toContain("Arrows");
});
