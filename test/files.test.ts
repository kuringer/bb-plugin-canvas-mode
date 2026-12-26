// Files the user puts on the canvas: upload in parts, cards, what the agent reads about them.
import { randomUUID } from "node:crypto";
import { readdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";
import { cardSize, kindOf } from "../shared/files";
import { type CanvasHost, host } from "./fixture";
import { PNG, T } from "./host";

const send = (h: CanvasHost, id: string, at: number, body: Buffer) =>
  h.harness.behavior.fetchHttp("POST", `/upload?id=${id}&at=${at}`, { body: new Uint8Array(body), headers: { "content-type": "application/json" } });
const upload = async (h: CanvasHost, bytes = PNG) => {
  const id = randomUUID();
  expect((await send(h, id, 0, bytes)).status).toBe(200);
  return id;
};
const at = { x: 10, y: 20, w: 200, h: 136 };
const add = (h: CanvasHost, files: { upload: string; name: string; pixels?: { w: number; h: number } }[]) =>
  h.rpc<{ ids: string[] }>("addFiles", { parent: null, files: files.map((f) => ({ ...f, ...at })) });
const files = async (h: CanvasHost) => (await readdir(h.dir())).filter((f) => /^incoming-|\.(png|mp4)$/.test(f));

it("puts together the parts of a file, also when one comes twice", async () => {
  const h = await host();
  const id = randomUUID();
  expect((await send(h, id, 4, PNG.subarray(4))).status).toBe(409);
  await send(h, id, 0, PNG.subarray(0, 4));
  await send(h, id, 4, PNG.subarray(4));
  expect(await (await send(h, id, 4, PNG.subarray(4))).json()).toEqual({ size: PNG.length });
  await add(h, [{ upload: id, name: "Shot.PNG" }]);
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

it("adds all files or none and leaves nothing behind", async () => {
  const h = await host();
  const good = await upload(h), fake = await upload(h, Buffer.from("<svg/>")), rest = await upload(h);
  await expect(add(h, [{ upload: good, name: "a.png" }, { upload: fake, name: "b.png" }, { upload: rest, name: "c.png" }])).rejects.toThrow("not what its name says");
  await expect(add(h, [{ upload: await upload(h), name: "a.svg" }])).rejects.toThrow("not a picture");
  expect((await h.canvas()).artifacts).toEqual([]);
  expect(await files(h)).toEqual([]);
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
  const { ids: [id = ""] } = await add(h, [{ upload: await upload(h), name: "Shot.png", pixels: { w: 800, h: 600 } }]);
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
  const { ids } = await add(h, [{ upload: await upload(h), name: "Wide.png", pixels: { w: 9000, h: 600 } }]);
  expect((await h.tool("canvas_mode_read", { ids })).text).toContain(`Not shown here: the pictures of ${ids[0]}. Open the file`);
});

it("keeps the user's file as a version when the agent replaces it, without passing it for words", async () => {
  const h = await host();
  await add(h, [{ upload: await upload(h), name: "Shot.png" }]);
  const a = await h.only();
  const other = join(h.dir(), "other.png");
  await writeFile(other, Buffer.concat([PNG, Buffer.from("x")]));
  expect((await h.tool("canvas_mode_update", { id: a.id, rev: a.rev, image: other })).error).toBe(false);
  expect(await h.only()).toMatchObject({ writtenBy: "agent", kept: 1 });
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
