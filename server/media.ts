// Media files of artifacts: copied into the plugin's directory when the agent or the user adds them, so the canvas
// keeps them after a restart even when the original file is gone. Served to the app by GET /media?f=<name>.
// A file of the user comes from the browser in parts by POST /upload, then `adopt` makes it a file of a card.
import { createHash, randomUUID } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { copyFile, open, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import { extname, isAbsolute, join } from "node:path";
import { Readable } from "node:stream";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { extOf, isFile, kindOf, MAX_MB, type Media, MIME } from "../shared/files";
import type { Artifact, MediaContent } from "../shared/model";
import { CanvasError } from "./db";

const FORMATS: Record<Media, string> = { image: "png, jpg, webp and gif are supported. Put an SVG into html", video: "mp4 and webm are supported", audio: "wav, mp3, m4a, ogg and opus are supported" };
const NAME = /^[0-9a-f-]{36}\.(png|jpe?g|webp|gif|mp4|webm|wav|mp3|m4a|ogg|opus)$/;
/** A file on its way from the browser. */
const INCOMING = "incoming-";
const UPLOAD = /^[0-9a-f-]{36}$/;
/** An upload nobody goes on with for this long is over. */
const STALE_MS = 3_600_000;
type Upload = { upload: string; name: string; size: number; pixels?: MediaContent["pixels"] };
/** What models take in a thread with many pictures. */
const LOOK_PX = 2000, LOOK_BYTES = 3_500_000;
/** A picture often has the ending of another format; a model refuses it under the wrong type. */
function imageType(b: Buffer) {
  const tag = b.toString("latin1");
  if (tag.startsWith("\x89PNG")) return "image/png";
  if (tag.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (tag.startsWith("GIF8")) return "image/gif";
  return tag.startsWith("RIFF") && tag.startsWith("WEBP", 8) ? "image/webp" : undefined;
}
/** The name alone proves nothing: a link called shot.png may lead to a private key. */
const isReal: Record<Media, (head: Buffer, ext: string) => boolean> = {
  image: (b) => imageType(b) !== undefined,
  audio: (b, ext) => {
    const tag = b.toString("latin1");
    if (ext === ".wav") return tag.startsWith("RIFF") && tag.startsWith("WAVE", 8);
    if (ext === ".m4a") return tag.startsWith("ftyp", 4) && /^(M4A |iso[m2-9]|mp4[12]|dash)/.test(tag.slice(8));
    if (ext === ".mp3") {
      // ID3 tag or a Layer III frame with a valid MPEG version and sample rate.
      const [, header = 0, rate = 0] = b;
      return tag.startsWith("ID3") || (b.length >= 4 && b[0] === 255 && (header & 0xe6) === 0xe2 && (header & 24) !== 8 && (rate & 12) !== 12 && rate < 240);
    }
    return tag.startsWith("OggS") && (tag.includes("OpusHead") || (ext === ".ogg" && tag.includes("vorbis")));
  },
  video: (b) => b.subarray(4, 8).toString("latin1") === "ftyp" || b.subarray(0, 4).toString("hex") === "1a45dfa3",
};

/** The 1 part a player asks for. null = the whole file, also for a form we do not know, "beyond" = nothing is there. */
export function rangeOf(header: string | undefined, size: number): { start: number; end: number } | "beyond" | null {
  const [, from, to] = /^bytes=(\d*)-(\d*)$/.exec(header ?? "") ?? [];
  if (!from && !to) return null;
  const start = from ? Number(from) : Math.max(0, size - Number(to));
  const end = from && to ? Math.min(Number(to), size - 1) : size - 1;
  if (from && to && Number(to) < start) return null;
  return start < size ? { start, end } : "beyond";
}

async function digestOf(path: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}
async function headOf(path: string) {
  const file = await open(path);
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(512), 0, 512, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
}

export function registerMedia(bb: BbPluginApi) {
  const pathOf = (name: string) => join(bb.storage.experimental_directory(), name);
  const small = (kind: Media, bytes: number) => {
    if (bytes > MAX_MB[kind] * 1_000_000) throw new CanvasError(`${kind}: the file is over ${MAX_MB[kind]} MB, make it smaller.`);
  };
  /** What the card remembers about the copy `file`, once its bytes are what the name says. */
  const checked = async (kind: Media, path: string, file: string, source: string): Promise<MediaContent> => {
    const ext = extOf(file), head = await headOf(path);
    if (!isReal[kind](head, ext)) throw new CanvasError(`${kind}: the file is not what its name says; only ${FORMATS[kind]}.`);
    return { file, mime: (kind === "image" ? imageType(head) : MIME[kind][ext]) ?? "", source, digest: await digestOf(path) };
  };
  /** Clears unfinished uploads nobody wrote to since `before`. */
  const sweep = async (before: number) => {
    for (const name of await readdir(bb.storage.experimental_directory())) {
      if (name.startsWith(INCOMING) && (await stat(pathOf(name))).mtimeMs < before) await unlink(pathOf(name));
    }
  };
  const swept = (e: unknown) => bb.log.warn(`canvas-mode: unfinished uploads were not cleared: ${e}`);
  void sweep(Date.now()).catch(swept);

  /** 1 part of a file. `at` = where it belongs: a part that comes twice, even late, writes the same bytes over themselves. bb takes only this content type; the body are the plain bytes. */
  bb.http.route("POST", "/upload", async (c) => {
    const id = c.req.query("id") ?? "", at = Number(c.req.query("at"));
    if (!UPLOAD.test(id) || !Number.isSafeInteger(at) || at < 0) return c.text("bad upload", 400);
    const path = pathOf(INCOMING + id);
    if (at > (await stat(path).then((s) => s.size, () => 0))) return c.text("a part is missing", 409);
    if (!at) void sweep(Date.now() - STALE_MS).catch(swept);
    const file = await open(path, constants.O_RDWR | constants.O_CREAT);
    try {
      let end = at;
      for await (const part of (c.req.raw.body ?? []) as unknown as AsyncIterable<Uint8Array>) {
        if (end + part.length > MAX_MB.video * 1_000_000) return c.text("the file is too large", 413);
        await file.write(part, 0, part.length, end);
        end += part.length;
      }
      return c.json({ size: end });
    } finally {
      await file.close();
    }
  });
  bb.http.route("GET", "/media", async (c) => {
    const name = c.req.query("f") ?? "";
    if (!NAME.test(name)) return c.text("bad name", 400);
    const size = await stat(pathOf(name)).then((s) => s.size, () => null);
    if (size === null) return c.text("not found", 404);
    const range = rangeOf(c.req.header("range"), size);
    if (range === "beyond") return c.body(null, 416, { "content-range": `bytes */${size}` });
    const { start, end } = range ?? { start: 0, end: size - 1 };
    // Streamed: jumping in a long video must not read it into bb's memory.
    return c.body(Readable.toWeb(createReadStream(pathOf(name), { start, end: Math.max(end, 0) })) as ReadableStream, range ? 206 : 200, {
      "content-type": { ...MIME.image, ...MIME.video, ...MIME.audio }[extname(name)] ?? "application/octet-stream",
      "content-length": String(end - start + 1),
      ...(range && { "content-range": `bytes ${start}-${end}/${size}` }),
      "accept-ranges": "bytes",
      "x-content-type-options": "nosniff",
      "cache-control": "private, max-age=31536000, immutable",
    });
  });

  /** The machine the thread runs on. `here` = the plugin runs on it too. */
  async function machineOf(threadId: string) {
    const { environmentId } = await bb.sdk.threads.get({ threadId });
    const hostId = environmentId ? (await bb.sdk.environments.get({ environmentId })).hostId : null;
    return hostId ? { hostId, here: hostId === (await bb.sdk.system.config()).primaryHostId } : { here: true };
  }

  return {
    /** Read a legacy picture before replacing it. New copies already carry a digest. */
    async legacyDigest(content: string) {
      const image = JSON.parse(content) as MediaContent;
      if (image.digest || !NAME.test(image.file)) return;
      const bytes = await readFile(pathOf(image.file)).catch(() => null);
      return bytes ? createHash("sha256").update(bytes).digest("hex") : undefined;
    },
    /** Copies the file from the machine the thread runs on. */
    async take(threadId: string, kind: Media, path: string): Promise<MediaContent> {
      const ext = extOf(path);
      if (!isAbsolute(path)) throw new CanvasError(`${kind}: give an absolute path to the file.`);
      if (!(ext in MIME[kind])) throw new CanvasError(`${kind}: only ${FORMATS[kind]}.`);
      const file = `${randomUUID()}${ext}`;
      const copy = pathOf(file);
      const { here, ...machine } = await machineOf(threadId);
      try {
        // ponytail: a crash before the row is written leaves the file behind; sweep the directory at start if it ever matters
        const from = here ? await stat(path).catch(() => null) : null;
        if (from?.isFile()) {
          small(kind, from.size);
          await copyFile(path, copy, constants.COPYFILE_FICLONE);
        } else {
          // ponytail: bb gives a file of another machine only as a whole; a stream if long videos from there ever matter
          const read = await bb.sdk.files.read({ path, ...machine });
          const bytes = Buffer.from(read.content, read.contentEncoding === "base64" ? "base64" : "utf8");
          small(kind, bytes.length);
          await writeFile(copy, bytes);
        }
        return await checked(kind, copy, file, path);
      } catch (e) {
        await unlink(copy).catch(() => {});
        throw e;
      }
    },
    /** Makes an uploaded file that of a card. Its source is our copy: the agent has no other way to it. */
    async adopt({ upload, name, size, pixels }: Upload): Promise<{ kind: Media; content: string }> {
      const from = pathOf(INCOMING + upload);
      try {
        const kind = kindOf(name);
        if (!kind) throw new CanvasError("it is not a picture, a sound or a video.");
        small(kind, size);
        if ((await stat(from).catch(() => null))?.size !== size) throw new CanvasError("a part of it did not arrive.");
        // The same upload again gives the same name, so `store.withFile` finds the card it already has.
        const file = `${upload}${extOf(name)}`;
        const content = await checked(kind, from, file, pathOf(file));
        // ponytail: a crash before the row is written leaves the file behind, as in `take`
        await rename(from, pathOf(file));
        return { kind, content: JSON.stringify({ ...content, pixels }) };
      } catch (e) {
        await unlink(from).catch(() => {});
        throw e;
      }
    },
    /** The picture itself for the agent, or null when a model would refuse it: that would block every later turn of the thread. */
    async look(content: string) {
      const { file, mime, pixels } = JSON.parse(content) as MediaContent;
      if (!pixels || Math.max(pixels.w, pixels.h) > LOOK_PX) return null;
      const bytes = await readFile(pathOf(file)).catch(() => null);
      return bytes && bytes.length <= LOOK_BYTES ? { type: "image" as const, data: bytes.toString("base64"), mimeType: mime } : null;
    },
    async drop(artifacts: readonly Pick<Artifact, "kind" | "content">[]) {
      for (const a of artifacts) if (isFile(a.kind)) await unlink(pathOf((JSON.parse(a.content) as MediaContent).file)).catch(() => {});
    },
  };
}
export type MediaFiles = ReturnType<typeof registerMedia>;
