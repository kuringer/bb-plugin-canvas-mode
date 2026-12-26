// Media files of artifacts: copied into the plugin's directory when the agent adds them, so the canvas
// keeps them after a restart even when the original file is gone. Served to the app by GET /media?f=<name>.
import { createHash, randomUUID } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { copyFile, open, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { extname, isAbsolute, join } from "node:path";
import { Readable } from "node:stream";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { Artifact, MediaContent } from "../shared/model";
import { CanvasError } from "./db";

type Media = "image" | "video" | "audio";
export const isFile = (kind: string | null): kind is Media => kind === "image" || kind === "video" || kind === "audio";
/** No SVG: opened as its own document it could run script on bb's origin. An SVG belongs into a page artifact. */
const MIME: Record<Media, Record<string, string>> = {
  image: { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" },
  audio: { ".wav": "audio/wav", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".ogg": "audio/ogg", ".opus": "audio/ogg" },
  video: { ".mp4": "video/mp4", ".webm": "video/webm" },
};
const FORMATS: Record<Media, string> = { image: "png, jpg, webp and gif are supported. Put an SVG into html", video: "mp4 and webm are supported", audio: "wav, mp3, m4a, ogg and opus are supported" };
const MAX_MB: Record<Media, number> = { image: 15, video: 500, audio: 50 };
const NAME = /^[0-9a-f-]{36}\.(png|jpe?g|webp|gif|mp4|webm|wav|mp3|m4a|ogg|opus)$/;
/** The name alone proves nothing: a link called shot.png may lead to a private key. */
const isReal: Record<Media, (head: Buffer, ext: string) => boolean> = {
  image: (b) =>
    b.subarray(0, 4).toString("hex") === "89504e47" || b.subarray(0, 3).toString("hex") === "ffd8ff" || b.subarray(0, 4).toString("latin1") === "GIF8" ||
    (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP"),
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
      const ext = extname(path).toLowerCase();
      const mime = MIME[kind][ext];
      if (!isAbsolute(path)) throw new CanvasError(`${kind}: give an absolute path to the file.`);
      if (!mime) throw new CanvasError(`${kind}: only ${FORMATS[kind]}.`);
      const file = `${randomUUID()}${ext}`;
      const copy = pathOf(file);
      const small = (bytes: number) => {
        if (bytes > MAX_MB[kind] * 1_000_000) throw new CanvasError(`${kind}: the file is over ${MAX_MB[kind]} MB, make it smaller.`);
      };
      const { here, ...machine } = await machineOf(threadId);
      try {
        // ponytail: a crash before the row is written leaves the file behind; sweep the directory at start if it ever matters
        const from = here ? await stat(path).catch(() => null) : null;
        if (from?.isFile()) {
          small(from.size);
          await copyFile(path, copy, constants.COPYFILE_FICLONE);
        } else {
          // ponytail: bb gives a file of another machine only as a whole; a stream if long videos from there ever matter
          const read = await bb.sdk.files.read({ path, ...machine });
          const bytes = Buffer.from(read.content, read.contentEncoding === "base64" ? "base64" : "utf8");
          small(bytes.length);
          await writeFile(copy, bytes);
        }
        if (!isReal[kind](await headOf(copy), ext)) throw new CanvasError(`${kind}: the file is not what its name says; only ${FORMATS[kind]}.`);
        return { file, mime, source: path, digest: await digestOf(copy) };
      } catch (e) {
        await unlink(copy).catch(() => {});
        throw e;
      }
    },
    async drop(artifacts: readonly Pick<Artifact, "kind" | "content">[]) {
      for (const a of artifacts) if (isFile(a.kind)) await unlink(pathOf((JSON.parse(a.content) as MediaContent).file)).catch(() => {});
    },
  };
}
export type MediaFiles = ReturnType<typeof registerMedia>;
