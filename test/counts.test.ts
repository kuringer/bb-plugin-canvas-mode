import { expect, it } from "vitest";
import { card, host } from "./fixture";
import { T } from "./host";

it("counts the cards of a thread also inside folders, not the folders and not the trash", async () => {
  const h = await host();
  const count = async () => (await h.rpc<Record<string, number>>("counts", { keys: [T, "thr_other"] }));
  expect(await count()).toEqual({ [T]: 0, thr_other: 0 });
  const [a, b, c] = [await card(h, "A"), await card(h, "B"), await card(h, "C")];
  const { id } = await h.rpc<{ id: string }>("group", { ids: [a, b] });
  expect(await count()).toEqual({ [T]: 3, thr_other: 0 });
  await h.rpc("remove", { ids: [c] });
  expect(await count()).toMatchObject({ [T]: 2 });
  await h.rpc("remove", { ids: [id] });
  expect(await count()).toMatchObject({ [T]: 0 });
});

it("a deleted thread has no cards and its old count is read again", async () => {
  const h = await host();
  await card(h, "A");
  const told = h.harness.inspection.experimental_rpcInvalidations;
  const before = told.length;
  await h.harness.behavior.emitThreadEvent("thread.deleted", { thread: { id: T } } as never);
  expect(await h.rpc("counts", { keys: [T] })).toEqual({ [T]: 0 });
  expect(told.slice(before).flat()).toContain(`chat:${T}`);
});
