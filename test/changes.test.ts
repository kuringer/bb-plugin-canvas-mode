import { expect, it } from "vitest";
import type { Artifact } from "../shared/model";
import { card, host } from "./fixture";

it("a rename during an edit keeps the new name and the user's text on the same note", async () => {
  const h = await host();
  const { id, rev } = await h.rpc<Artifact>("addNote", { text: "Before", x: 0, y: 0 });
  await h.tool("canvas_mode_update", { id, rev, name: "Budget" });
  expect(await h.only()).toMatchObject({ title: "Budget", rev: 2 });
  await h.rpc("saveNote", { id, baseRev: rev, text: "After" });
  expect((await h.canvas()).artifacts).toMatchObject([{ id, title: "Budget", content: "After", rev: 3, writtenBy: "user" }]);
});

it("reports a cleared note once, not an untouched blank note", async () => {
  const h = await host();
  const { id, rev } = await h.rpc<Artifact>("addNote", { text: "Use red", x: 0, y: 0 });
  const first = await h.compose();
  expect(first.text).toContain("> Use red");
  await h.rpc("sent", { version: first.version, selected: [] });
  const blank = await h.rpc<Artifact>("addNote", { text: "", x: 500, y: 0 });
  await h.rpc("saveNote", { id, baseRev: rev, text: "" });
  const { text, version } = await h.compose();
  expect(text).toContain(`- ${id} (rev 2), cleared by the user`);
  expect(text).not.toContain(blank.id);
  expect(text).not.toContain("Use red");
  await h.rpc("sent", { version, selected: [] });
  expect((await h.compose()).text).not.toContain("cleared");
});

it("keeps only pending deletion notices through purge, with their original delivery version", async () => {
  const h = await host();
  const a = await card(h, "Retired", { text: "Old body" });
  const b = await card(h, "Later");
  await h.rpc("remove", { ids: [a] });
  const first = await h.compose();
  await h.rpc("purge", { ids: [a] });
  await h.rpc("remove", { ids: [b] });
  expect((await h.compose()).text).toContain(`- ${a} "Retired" (text, rev 1)`);
  await h.rpc("purge", { ids: [b] });
  await h.reload();
  await h.rpc("sent", { version: first.version, selected: [] });
  const next = await h.compose();
  expect(next.text).not.toContain("Retired");
  expect(next.text).toContain(`- ${b} "Later"`);
  await h.rpc("sent", { version: next.version, selected: [] });
  expect((await h.compose()).text).not.toContain("Deleted by the user");
});
