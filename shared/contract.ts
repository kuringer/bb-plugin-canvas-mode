import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { COMMENT_COUNT, commentSchema, draftSchema } from "./comments";
import { KINDS, NOTE_MAX, type Snapshot } from "./model";

const threadId = z.string().min(1).max(64);
const ids = z.array(z.string().max(12)).max(200);
const actor = z.enum(["agent", "user"]);
const artifact = z.object({
  id: z.string(), kind: z.enum(KINDS), title: z.string(), content: z.string(), rev: z.number(),
  x: z.number(), y: z.number(), w: z.number(), h: z.number(), placedBy: actor, createdBy: actor, writtenBy: z.enum(["user", "agent", "both"]),
});
const receipt = z.object({ id: z.int().positive(), seq: z.int().positive() });
const comments = z.array(z.int().positive()).max(COMMENT_COUNT);
const snapshot = z.object({ comments: z.array(commentSchema).max(COMMENT_COUNT), version: z.number(), artifacts: z.array(artifact), working: z.array(z.string()) }) satisfies z.ZodType<Snapshot>;
const version = z.object({ version: z.number() });
const at = z.number().finite();

export const contract = defineRpcContract({
  /** The user opened the canvas: the thread switches to canvas mode. */
  open: { input: z.object({ threadId }), output: snapshot },
  /** The user went back to Chat: an unused canvas switches off again. */
  leave: { input: z.object({ threadId }), output: z.null() },
  canvas: { input: z.object({ threadId }), output: snapshot },
  layout: { input: z.object({ threadId, items: z.array(z.object({ id: z.string(), x: at.optional(), y: at.optional(), w: at.optional(), h: at.optional() })).max(200) }), output: version },
  addNote: { input: z.object({ threadId, text: z.string().max(NOTE_MAX), x: at, y: at }), output: artifact },
  saveNote: { input: z.object({ threadId, id: z.string(), baseRev: z.number(), text: z.string().max(NOTE_MAX) }), output: artifact },
  remove: { input: z.object({ threadId, ids }), output: version },
  restore: { input: z.object({ threadId, ids }), output: version },
  putComment: { input: z.object({ threadId, draft: draftSchema, edit: receipt.optional() }), output: snapshot },
  dropComment: { input: z.object({ threadId, ...receipt.shape }), output: snapshot },
  /** The agent-only part of a message: marked artifacts + what the user changed since the last one. */
  compose: { input: z.object({ threadId, selected: ids, locations: z.array(receipt.extend({ anchor: draftSchema.shape.anchor })).max(COMMENT_COUNT).optional() }), output: z.object({ text: z.string(), version: z.number(), comments }) },
  /** bb accepted the message: its changes are delivered. `selected` = what the agent works on now. */
  sent: { input: z.object({ threadId, version: z.int().nonnegative(), selected: ids, comments: comments.optional(), queueId: z.string().min(1).max(128).optional() }), output: snapshot },
});
export type Contract = typeof contract;
