import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { rangeOf } from "../server/media";
import { type CanvasHost, host } from "./fixture";

const MP4 = Buffer.concat([Buffer.from("00000018", "hex"), Buffer.from("ftypmp42"), Buffer.from("0123456789".repeat(20))]);
let dir = "", file = "";
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "canvas-media-"));
  file = join(dir, "film.mp4");
  await writeFile(file, MP4);
});
afterAll(() => rm(dir, { recursive: true }));

const get = (h: CanvasHost, name: string, range?: string) => h.harness.behavior.fetchHttp("GET", `/media?f=${name}`, range ? { headers: { range } } : {});
const nameOf = (content: string) => (JSON.parse(content) as { file: string }).file;

it("copies a video from this machine and serves the parts a player asks for", async () => {
  const h = await host();
  expect(await h.tool("canvas_mode_create", { name: "Film", video: file })).toMatchObject({ error: false });
  const a = await h.only();
  expect(a).toMatchObject({ kind: "video", w: 640, h: 396 });
  const name = nameOf(a.content);
  const whole = await get(h, name);
  expect([whole.status, whole.headers.get("content-type"), whole.headers.get("accept-ranges"), whole.headers.get("content-length")]).toEqual([200, "video/mp4", "bytes", String(MP4.length)]);
  expect(Buffer.from(await whole.arrayBuffer())).toEqual(MP4);
  const part = await get(h, name, "bytes=12-15");
  expect([part.status, part.headers.get("content-range"), await part.text()]).toEqual([206, `bytes 12-15/${MP4.length}`, "0123"]);
  expect((await get(h, name, "bytes=9999-")).status).toBe(416);
});

it.each([
  ["wav", "RIFF....WAVEfmt ", "audio/wav"],
  ["mp3", "ID3....", "audio/mpeg"],
  ["mp3", "\xff\xfb\x90\x64", "audio/mpeg"],
  ["m4a", "....ftypM4A ", "audio/mp4"],
  ["m4a", "....ftypiso5", "audio/mp4"],
  ["ogg", "OggS.......................\x01vorbis", "audio/ogg"],
  ["opus", "OggS.......................OpusHead", "audio/ogg"],
])("creates, reads, streams and replaces a %s sound", async (ext, magic, mime) => {
  const audio = join(dir, `tone.${ext}`);
  const replacement = join(dir, "replacement.wav");
  await writeFile(audio, magic, "latin1");
  await writeFile(replacement, "RIFF....WAVEfmt changed");
  const h = await host();
  expect((await h.tool("canvas_mode_create", { name: "Tone", audio })).error).toBe(false);
  const a = await h.only();
  expect(a).toMatchObject({ kind: "audio", w: 360, h: 146 });
  const read = (await h.tool("canvas_mode_read", { ids: [a.id] })).text;
  expect(read).toContain("| audio |");
  expect(read).toContain(audio);
  const name = nameOf(a.content);
  const part = await get(h, name, "bytes=0-2");
  expect([part.status, part.headers.get("content-type"), part.headers.get("content-range")]).toEqual([206, mime, `bytes 0-2/${magic.length}`]);
  expect(Buffer.from(await part.arrayBuffer())).toEqual(Buffer.from(magic.slice(0, 3), "latin1"));
  expect((await h.tool("canvas_mode_update", { id: a.id, rev: a.rev, audio: replacement })).error).toBe(false);
  const next = await h.only();
  expect(next.rev).toBe(2);
  expect(JSON.parse(next.content)).toMatchObject({ source: replacement, digest: expect.any(String) });
  expect(await h.rpc("version", { id: a.id, n: 1 })).toEqual({ content: a.content });
  expect((await get(h, name)).status).toBe(200);
});

it("rejects disguised sounds and discards the copies", async () => {
  const h = await host();
  for (const ext of ["wav", "mp3", "m4a", "ogg", "opus"]) {
    const audio = join(dir, `fake.${ext}`);
    await writeFile(audio, "RIFF....WEBP");
    expect((await h.tool("canvas_mode_create", { name: "Fake", audio })).text).toContain("not what its name says");
  }
  expect((await readdir(h.dir())).filter((f) => /\.(wav|mp3|m4a|ogg|opus)$/.test(f))).toEqual([]);
  expect((await h.canvas()).artifacts).toEqual([]);
});

it("reads the ranges players send", () => {
  expect(rangeOf(undefined, 100)).toBeNull();
  expect(rangeOf("bytes=0-", 100)).toEqual({ start: 0, end: 99 });
  expect(rangeOf("bytes=90-500", 100)).toEqual({ start: 90, end: 99 });
  expect(rangeOf("bytes=-10", 100)).toEqual({ start: 90, end: 99 });
  expect(rangeOf("bytes=-500", 100)).toEqual({ start: 0, end: 99 });
  expect(rangeOf("bytes=100-", 100)).toBe("beyond");
  expect(rangeOf("bytes=-0", 100)).toBe("beyond");
  // More parts at once and nonsense: the whole file.
  for (const odd of ["bytes=0-1,5-6", "bytes=5-2", "bytes=-", "lines=1-2"]) expect(rangeOf(odd, 100)).toBeNull();
});

it("refuses what is not a video and leaves no copy behind", async () => {
  const h = await host();
  const copies = async () => (await readdir(h.dir())).filter((f) => f.endsWith(".mp4"));
  const key = join(dir, "key.mp4");
  await writeFile(key, "-----BEGIN OPENSSH PRIVATE KEY-----");
  expect((await h.tool("canvas_mode_create", { name: "K", video: key })).text).toContain("not what its name says");
  expect((await h.tool("canvas_mode_create", { name: "K", video: join(dir, "film.mov") })).text).toContain("mp4 and webm");
  expect((await h.tool("canvas_mode_create", { name: "K", video: "film.mp4" })).text).toContain("absolute path");
  expect((await h.tool("canvas_mode_create", { name: "K", image: file })).error).toBe(true);
  expect((await h.canvas()).artifacts).toEqual([]);
  expect(await copies()).toEqual([]);
  await h.tool("canvas_mode_create", { name: "Film", video: file });
  const a = await h.only();
  await h.tool("canvas_mode_update", { id: a.id, rev: 1, video: file });
  // A second copy of the same bytes does not replace the first.
  expect(await h.only()).toMatchObject({ content: a.content, n: 1, kept: 0 });
  expect((await get(h, nameOf((await h.only()).content))).status).toBe(200);
  expect(await copies()).toHaveLength(1);
});
