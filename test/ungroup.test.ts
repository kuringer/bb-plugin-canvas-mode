import { expect, it } from "vitest";
import type { Artifact, Snapshot } from "../shared/model";
import { host } from "./fixture";

it("undo Take apart restores only live children and their positions under one version", async () => {
  const h = await host();
  const { id } = await h.rpc<{ id: string }>("group", { ids: [] });
  const add = (x: number) => h.rpc<Artifact>("addNote", { text: "Note", x, y: 40, parent: id });
  const keep = await add(25), deleted = await add(300), purged = await add(600);
  const items = [keep, deleted, purged].map(({ id, x, y }) => ({ id, x, y }));
  await h.rpc("ungroup", { id });
  await h.rpc("remove", { ids: [deleted.id, purged.id] });
  await h.rpc("purge", { ids: [purged.id] });
  const before = await h.canvas();
  const after = await h.rpc<Snapshot>("regroup", { id, items });
  expect(after.version).toBe(before.version + 1);
  expect(after.artifacts).toMatchObject([{ id, kind: "folder" }, { id: keep.id, parent: id, x: keep.x, y: keep.y }]);
  expect(after.trashed).toBe(1);
});

it("an invalid child rolls back the folder and earlier moves too", async () => {
  const h = await host();
  const { id } = await h.rpc<{ id: string }>("group", { ids: [] });
  const note = await h.rpc<Artifact>("addNote", { text: "Note", x: 25, y: 40, parent: id });
  const other = await h.rpc<{ id: string }>("group", { ids: [] });
  await h.rpc("ungroup", { id });
  const before = await h.canvas();
  await expect(h.rpc("regroup", { id, items: [note, other].map(({ id }) => ({ id, x: 0, y: 0 })) })).rejects.toThrow(/another folder/);
  expect(await h.canvas()).toEqual(before);
});
