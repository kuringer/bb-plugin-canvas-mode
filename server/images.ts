// Pictures of image artifacts: copied into the plugin's directory when the agent adds them, so the canvas
// keeps them after a restart even when the original file is gone. Served to the app by GET /image?f=<name>.
import { createHash, randomUUID } from "node:crypto";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { extname, isAbsolute, join } from "node:path";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { Artifact, ImageContent } from "../shared/model";
import { CanvasError } from "./db";

/** No SVG: opened as its own document it could run script on bb's origin. An SVG belongs into a page artifact. */
const MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" };
const NAME = /^[0-9a-f-]{36}\.(png|jpe?g|webp|gif)$/;
/** The name alone proves nothing: a link called shot.png may lead to a private key. */
const isPicture = (b: Buffer) =>
  b.subarray(0, 4).toString("hex") === "89504e47" || b.subarray(0, 3).toString("hex") === "ffd8ff" || b.subarray(0, 4).toString("latin1") === "GIF8" ||
  (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP");
const MAX_BYTES = 15_000_000;

export function registerImages(bb: BbPluginApi) {
  const pathOf = (name: string) => join(bb.storage.experimental_directory(), name);
  bb.http.route("GET", "/image", async (c) => {
    const name = c.req.query("f") ?? "";
    if (!NAME.test(name)) return c.text("bad name", 400);
    const bytes = await readFile(pathOf(name)).catch(() => null);
    if (!bytes) return c.text("not found", 404);
    return c.body(new Uint8Array(bytes), 200, {
      "content-type": MIME[extname(name)] ?? "application/octet-stream",
      "x-content-type-options": "nosniff",
      "cache-control": "private, max-age=31536000, immutable",
    });
  });
  return {
    /** Read a legacy picture before replacing it. New copies already carry a digest. */
    async legacyDigest(content: string) {
      const image = JSON.parse(content) as ImageContent;
      if (image.digest || !NAME.test(image.file)) return;
      const bytes = await readFile(pathOf(image.file)).catch(() => null);
      return bytes ? createHash("sha256").update(bytes).digest("hex") : undefined;
    },
    /** Copies the file from the machine the thread runs on. */
    async take(threadId: string, path: string): Promise<ImageContent> {
      const ext = extname(path).toLowerCase();
      if (!isAbsolute(path)) throw new CanvasError("image: give an absolute path to the file.");
      if (!MIME[ext]) throw new CanvasError("image: only png, jpg, webp and gif are supported. Put an SVG into html.");
      const { environmentId } = await bb.sdk.threads.get({ threadId });
      const hostId = environmentId ? (await bb.sdk.environments.get({ environmentId })).hostId : undefined;
      const file = await bb.sdk.files.read({ path, ...(hostId ? { hostId } : {}) });
      const bytes = Buffer.from(file.content, file.contentEncoding === "base64" ? "base64" : "utf8");
      if (bytes.length > MAX_BYTES) throw new CanvasError("image: the file is over 15 MB, make it smaller.");
      if (!isPicture(bytes)) throw new CanvasError("image: the file is not a png, jpg, webp or gif.");
      const name = `${randomUUID()}${ext}`;
      // ponytail: a crash before the row is written leaves the file behind; sweep the directory at start if it ever matters
      await writeFile(pathOf(name), bytes);
      return { file: name, mime: MIME[ext], source: path, digest: createHash("sha256").update(bytes).digest("hex") };
    },
    async drop(artifacts: readonly Pick<Artifact, "kind" | "content">[]) {
      for (const a of artifacts) if (a.kind === "image") await unlink(pathOf((JSON.parse(a.content) as ImageContent).file)).catch(() => {});
    },
  };
}
export type Images = ReturnType<typeof registerImages>;
