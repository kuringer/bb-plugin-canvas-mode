// Keep comment limits and the address of a marked part consistent across the page and the server.
import { z } from "zod";

export const COMMENT_MAX = 2000;
export const COMMENT_COUNT = 50;
export const REPLY_MAX = 500;
export const QUOTE_MAX = 400;
const percent = z.number().finite().min(0).max(100);
const anchorSchema = z.object({
  kind: z.enum(["block", "words", "cell", "chart", "note", "point", "element"]),
  label: z.string().min(1).max(120),
  quote: z.string().max(QUOTE_MAX),
  // A logical address, never a selector to execute against the host document.
  key: z.string().max(256),
  tag: z.string().min(1).max(64).optional(),
  start: z.int().nonnegative().optional(),
  x: percent, y: percent,
  rev: z.int().positive(),
});
export const draftSchema = z.object({
  artifactId: z.string().min(1).max(12),
  anchor: anchorSchema,
  text: z.string().max(COMMENT_MAX).trim().min(1),
});
export const commentSchema = draftSchema.extend({
  id: z.int().positive(), n: z.int().positive(), seq: z.int().positive(),
  state: z.enum(["draft", "queued", "working", "done"]),
  reply: z.string().max(REPLY_MAX).nullable(), changed: z.boolean(), seen: z.boolean(),
});
export type Anchor = z.infer<typeof anchorSchema>;
export type Draft = z.infer<typeof draftSchema>;
export type Annotation = z.infer<typeof commentSchema>;
