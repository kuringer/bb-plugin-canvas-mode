// Files the user puts on the canvas: upload in parts, cards, what the agent reads about them.
import { randomUUID } from "node:crypto";
import { readdir, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import { expect, it, vi } from "vitest";
import { cardSize, kindOf } from "../shared/files";
import { type CanvasHost, card, host } from "./fixture";
import { PNG, T } from "./host";

const send = (h: CanvasHost, id: string, at: number, body: Buffer) =>
  h.harness.behavior.fetchHttp("POST", `/upload?id=${id}&at=${at}`, { body: new Uint8Array(body), headers: { "content-type": "application/json" } });
const upload = async (h: CanvasHost, bytes = PNG) => {
  const id = randomUUID();
  expect((await send(h, id, 0, bytes)).status).toBe(200);
  return id;
};
const at = { x: 10, y: 20, w: 200, h: 136 };
const add = (h: CanvasHost, file: { upload: string; name: string; size?: number; pixels?: { w: number; h: number }; parent?: string }) =>
  h.rpc<{ id: string }>("addFile", { parent: null, size: PNG.length, ...at, ...file });
const files = async (h: CanvasHost) => (await readdir(h.dir())).filter((f) => /^incoming-|\.(png|mp4)$/.test(f));

it("puts together the parts of a file, also when one comes twice or late", async () => {
  const h = await host();
  const id = randomUUID();
  expect((await send(h, id, 4, PNG.subarray(4))).status).toBe(409);
  await send(h, id, 0, PNG.subarray(0, 4));
  await send(h, id, 4, PNG.subarray(4));
  expect(await (await send(h, id, 4, PNG.subarray(4))).json()).toEqual({ size: PNG.length });
  await send(h, id, 0, PNG.subarray(0, 4));
  await add(h, { upload: id, name: "Shot.PNG" });
  const a = await h.only();
  expect(a).toMatchObject({ kind: "image", title: "Shot.PNG", ...at, createdBy: "user", placedBy: "user", writtenBy: "user" });
  const { file, source } = JSON.parse(a.content) as { file: string; source: string };
  expect((await stat(source)).size).toBe(PNG.length);
  expect(Buffer.from(await (await h.harness.behavior.fetchHttp("GET", `/media?f=${file}`)).arrayBuffer())).toEqual(PNG);
  expect(await files(h)).toEqual([file]);
});

it("refuses a path in place of an id", async () => {
  const h = await host();
  for (const id of ["../x", "", "a".repeat(35)]) expect((await send(h, encodeURIComponent(id), 0, PNG)).status).toBe(400);
  expect((await send(h, randomUUID(), -1, PNG)).status).toBe(400);
});

it("refuses what is not whole or not what its name says and leaves nothing behind", async () => {
  const h = await host();
  const fake = Buffer.from("<svg/>");
  await expect(add(h, { upload: await upload(h, fake), size: fake.length, name: "b.png" })).rejects.toThrow("not what its name says");
  await expect(add(h, { upload: await upload(h), name: "a.svg" })).rejects.toThrow("not a picture");
  await expect(add(h, { upload: await upload(h, PNG.subarray(0, 5)), name: "a.png" })).rejects.toThrow("did not arrive");
  await expect(add(h, { upload: randomUUID(), name: "a.png" })).rejects.toThrow("did not arrive");
  expect((await h.canvas()).artifacts).toEqual([]);
  expect(await files(h)).toEqual([]);
});

it("gives the agent a picture under the type of its bytes, not of its name", async () => {
  const h = await host();
  const jpg = Buffer.from("ffd8ffe000104a46494600", "hex");
  const { id } = await add(h, { upload: await upload(h, jpg), size: jpg.length, name: "photo.png", pixels: { w: 800, h: 600 } });
  const read = await h.harness.behavior.callAgentTool("canvas_mode_read", { ids: [id] }, { threadId: T }) as { content: object[] };
  expect(read.content).toContainEqual({ type: "image", data: jpg.toString("base64"), mimeType: "image/jpeg" });
});

it("puts the file on the canvas when its folder is gone meanwhile", async () => {
  const h = await host();
  const folder = await card(h, "Photos", { folder: true });
  await h.rpc("remove", { ids: [folder] });
  await add(h, { upload: await upload(h), name: "a.png", parent: folder });
  expect(await h.only()).toMatchObject({ title: "a.png", parent: null });
});

it("tells about a file whose folder was in the trash during a message", async () => {
  const h = await host();
  const folder = await card(h, "Photos", { folder: true });
  await add(h, { upload: await upload(h), name: "missed.png", parent: folder });
  await h.rpc("remove", { ids: [folder] });
  const { text, version } = await h.compose();
  expect(text).not.toContain("missed.png");
  await h.rpc("sent", { version, selected: [] });
  await h.rpc("restore", { ids: [folder] });
  expect((await h.compose()).text).toContain("missed.png");
});

it("does not bring back a deleted thread", async () => {
  const h = await host();
  await h.compose();
  const id = await upload(h);
  await h.harness.behavior.emitThreadEvent("thread.deleted", { thread: makeThreadResponse({ id: T }) });
  await expect(add(h, { upload: id, name: "a.png" })).rejects.toThrow("The thread is deleted");
  expect(h.rows("SELECT id FROM artifacts")).toEqual([]);
  expect(await files(h)).toEqual([]);
});

it("keeps the file of a card when only the answer fails, drops it when the card fails", async () => {
  const h = await host();
  const prepare = h.db.prepare.bind(h.db);
  const breakAt = (part: string, nth: number) => {
    let seen = 0;
    const spy = vi.spyOn(h.db, "prepare").mockImplementation((sql) => {
      if (!sql.includes(part) || ++seen < nth) return prepare(sql);
      spy.mockRestore();
      throw new Error("broken");
    });
  };
  const [first, second] = [await upload(h), await upload(h)];
  breakAt("INSERT INTO artifacts", 1);
  await expect(add(h, { upload: first, name: "a.png" })).rejects.toThrow("broken");
  expect(await files(h)).toEqual([`incoming-${second}`]);
  // The first read looks for the folder, the second one makes the answer.
  breakAt("ORDER BY created_at, rowid", 2);
  await expect(add(h, { upload: second, name: "b.png" })).rejects.toThrow("broken");
  expect(await files(h)).toEqual([(JSON.parse((await h.only()).content) as { file: string }).file]);
});

it("clears an upload nobody goes on with", async () => {
  const h = await host();
  const [old, fresh] = [await upload(h), await upload(h)];
  const past = new Date(Date.now() - 2 * 3_600_000);
  await utimes(join(h.dir(), `incoming-${old}`), past, past);
  const next = await upload(h);
  await expect.poll(async () => (await files(h)).sort()).toEqual([`incoming-${fresh}`, `incoming-${next}`].sort());
});

it("clears uploads that never became a card at the next start", async () => {
  const h = await host();
  await upload(h);
  await writeFile(join(h.dir(), "keep.png"), PNG);
  const dir = h.dir();
  await h.reload();
  await expect.poll(() => readdir(dir)).not.toContainEqual(expect.stringMatching(/^incoming-/));
  expect(await readdir(dir)).toContain("keep.png");
});

it("tells the agent once and shows it the picture", async () => {
  const h = await host();
  const { id } = await add(h, { upload: await upload(h), name: "Shot.png", pixels: { w: 800, h: 600 } });
  const { text, version } = await h.compose();
  expect(text).toContain("Files the user put on the canvas");
  expect(text).toContain(`${id} `);
  expect(text).not.toContain("notes, new or changed");
  expect(text).not.toContain("Put back on the canvas");
  await h.rpc("sent", { version, selected: [] });
  expect((await h.compose()).text).not.toContain("Files the user put");
  const read = await h.harness.behavior.callAgentTool("canvas_mode_read", { ids: [id] }, { threadId: T }) as { content: { type: string; data?: string; mimeType?: string }[] };
  expect(read.content.map((c) => c.type)).toEqual(["text", "text", "image"]);
  expect(read.content[2]).toMatchObject({ data: PNG.toString("base64"), mimeType: "image/png" });
});

it("does not put a picture into the thread that a model would refuse", async () => {
  const h = await host();
  const { id } = await add(h, { upload: await upload(h), name: "Wide.png", pixels: { w: 9000, h: 600 } });
  expect((await h.tool("canvas_mode_read", { ids: [id] })).text).toContain(`Not shown here: the pictures of ${id}. Open the file`);
});

it("keeps the user's file as a version when the agent replaces it, without passing it for words", async () => {
  const h = await host();
  await add(h, { upload: await upload(h), name: "Shot.png" });
  const a = await h.only();
  const other = join(h.dir(), "other.png");
  await writeFile(other, Buffer.concat([PNG, Buffer.from("x")]));
  expect((await h.tool("canvas_mode_update", { id: a.id, rev: a.rev, image: other })).error).toBe(false);
  expect(await h.only()).toMatchObject({ writtenBy: "agent", kept: 1 });
  const { text } = await h.compose();
  expect(text).toMatch(/Files the user put on the canvas[^\n]*\n.*Version 2 is on the canvas now/);
  expect(text).not.toContain("Put back on the canvas");
  await h.rpc("revert", { id: a.id, rev: 2, n: 1 });
  expect(await h.only()).toMatchObject({ writtenBy: "user", content: a.content });
  expect((await h.compose()).text).not.toContain("notes, new or changed");
});

it("sizes the card by the picture", () => {
  expect(cardSize("image", { w: 300, h: 200 })).toEqual({ w: 300, h: 236 });
  expect(cardSize("image", { w: 3000, h: 1000 })).toEqual({ w: 480, h: 196 });
  expect(cardSize("image", { w: 1000, h: 4000 }).h).toBe(436);
  expect([kindOf("a.JPG"), kindOf("a.b.webm"), kindOf("a.svg"), kindOf("png")]).toEqual(["image", "video", null, null]);
});

it("an upload added again after a lost answer is the same card, also from the trash or an older version", async () => {
  const other = Buffer.concat([PNG, PNG]);
  const h = await host({ files: { "/x/b.png": other } });
  const id = randomUUID();
  const again = async () => {
    await send(h, id, 0, PNG);
    return (await add(h, { upload: id, name: "a.png" })).id;
  };
  const first = await again();
  expect(await again()).toBe(first);
  await h.rpc("remove", { ids: [first] });
  expect(await again()).toBe(first);
  expect(await h.only()).toMatchObject({ id: first, title: "a.png" });
  expect(await files(h)).toHaveLength(1);
  expect(await h.tool("canvas_mode_update", { id: first, rev: (await h.only()).rev, image: "/x/b.png" })).toMatchObject({ error: false });
  expect(await again()).toBe(first);
  expect((await h.canvas()).artifacts).toHaveLength(1);
  expect(await files(h)).toHaveLength(2);
});
