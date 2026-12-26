// Files a card can show: what the server accepts and what the page may offer to upload.
import { HEAD_H, MIN_H, MIN_W } from "./model";

export type Media = "image" | "video" | "audio";
export const isFile = (kind: string | null): kind is Media => kind === "image" || kind === "video" || kind === "audio";
/** No SVG: opened as its own document it could run script on bb's origin. An SVG belongs into a page artifact. */
export const MIME: Record<Media, Record<string, string>> = {
  image: { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif" },
  audio: { ".wav": "audio/wav", ".mp3": "audio/mpeg", ".m4a": "audio/mp4", ".ogg": "audio/ogg", ".opus": "audio/ogg" },
  video: { ".mp4": "video/mp4", ".webm": "video/webm" },
};
export const MAX_MB: Record<Media, number> = { image: 15, video: 500, audio: 50 };
/** Files the user adds at once. */
export const FILES_MAX = 50;

/** ".png" of "Shot.PNG", "" without one. */
export const extOf = (name: string) => /\.\w+$/.exec(name)?.[0].toLowerCase() ?? "";
export const kindOf = (name: string) => (Object.keys(MIME) as Media[]).find((kind) => extOf(name) in MIME[kind]) ?? null;

/** The most the content of a new card takes on the canvas; a smaller picture keeps its own size. */
const ROOM: Record<Media, { w: number; h: number }> = { image: { w: 480, h: 400 }, video: { w: 640, h: 480 }, audio: { w: 360, h: 110 } };
/** Size of a card around a picture or a video of the size `of`. */
export function cardSize(kind: Media, of?: { w: number; h: number }) {
  const room = ROOM[kind];
  if (!of?.w || !of.h) return { w: room.w, h: (kind === "audio" ? room.h : (room.w * 9) / 16) + HEAD_H };
  const scale = Math.min(1, room.w / of.w, room.h / of.h);
  return { w: Math.max(MIN_W, Math.round(of.w * scale)), h: Math.max(MIN_H, Math.round(of.h * scale) + HEAD_H) };
}
