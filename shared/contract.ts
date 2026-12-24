// Validate requests from the canvas page and the replies it gets from the server.
import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { COMMENT_COUNT, commentSchema, draftSchema } from "./comments";
import { KINDS, NOTE_MAX, type Snapshot, TITLE_MAX, type Trashed, type Turn } from "./model";

const threadId = z.string().min(1).max(64);
/** Cards in 1 call: "Select all" and "Empty trash" send everything at once. */
const MANY = 5000;
/** The server looks for a free place for each of these. */
const PLACED = 500;
const ids = z.array(z.string().max(12)).max(MANY);
const actor = z.enum(["agent", "user"]);
const artifact = z.object({
  id: z.string(), kind: z.enum(KINDS), title: z.string(), content: z.string(), parent: z.string().nullable(), rev: z.number(),
  x: z.number(), y: z.number(), w: z.number(), h: z.number(), placedBy: actor, createdBy: actor, writtenBy: z.enum(["user", "agent", "both"]),
});
const receipt = z.object({ id: z.int().positive(), seq: z.int().positive() });
const comments = z.array(z.int().positive()).max(COMMENT_COUNT);
const snapshot = z.object({ comments: z.array(commentSchema).max(COMMENT_COUNT), version: z.number(), artifacts: z.array(artifact), working: z.array(z.string()), trashed: z.number() }) satisfies z.ZodType<Snapshot>;
const version = z.object({ version: z.number() });
const at = z.number().finite();
const cardId = z.string().min(1).max(12);
const trashed = z.object({ artifact, count: z.number(), from: z.string().nullable() }) satisfies z.ZodType<Trashed>;

const turn = z.object({ after: z.number(), until: z.number().nullable(), cards: z.array(z.object({ id: z.string(), title: z.string(), isNew: z.boolean() })) }) satisfies z.ZodType<Turn>;
/** The chat reads the canvas of a thread again when it changes or a turn ends. */
export const chatTag = (thread: string) => `chat:${thread}`;

export const contract = defineRpcContract({
  /** The user opened the canvas: like `canvas`, but first compares the waiting messages with bb. */
  open: { input: z.object({ threadId }), output: snapshot },
  canvas: { input: z.object({ threadId }), output: snapshot },
  /** For the chat: what each turn made or changed. */
  turns: { input: z.object({ threadId }), output: z.array(turn), tags: (input) => [chatTag(input.threadId)] },
  /** For the chat: the content of the cards it shows; a deleted one is left out. */
  cards: { input: z.object({ threadId, ids: ids.max(4) }), output: z.array(artifact), tags: (input) => [chatTag(input.threadId)] },
  layout: { input: z.object({ threadId, items: z.array(z.object({ id: z.string(), x: at.optional(), y: at.optional(), w: at.optional(), h: at.optional() })).max(MANY) }), output: version },
  addNote: { input: z.object({ threadId, text: z.string().max(NOTE_MAX), x: at, y: at, parent: cardId.nullable().optional() }), output: artifact },
  saveNote: { input: z.object({ threadId, id: z.string(), baseRev: z.number(), text: z.string().max(NOTE_MAX) }), output: artifact },
  remove: { input: z.object({ threadId, ids }), output: snapshot },
  restore: { input: z.object({ threadId, ids }), output: snapshot },
  /** Puts cards on a surface: a folder or the canvas (`parent` null). Without x and y the server finds a free place. */
  arrange: { input: z.object({ threadId, items: z.array(z.object({ id: cardId, parent: cardId.nullable(), x: at.optional(), y: at.optional() })).min(1).max(PLACED) }), output: snapshot },
  /** A new folder on the canvas with these cards; without cards an empty one at x, y. */
  group: { input: z.object({ threadId, ids: ids.max(PLACED), x: at.optional(), y: at.optional() }), output: z.object({ id: z.string(), snapshot }) },
  /** Puts the cards of a folder back on the canvas and deletes the folder. */
  ungroup: { input: z.object({ threadId, id: cardId }), output: snapshot },
  rename: { input: z.object({ threadId, id: cardId, title: z.string().trim().min(1).max(TITLE_MAX) }), output: snapshot },
  trash: { input: z.object({ threadId }), output: z.array(trashed) },
  /** Deletes for good everything the user saw in the trash. `ids` back = with the cards of the folders. */
  purge: { input: z.object({ threadId, ids }), output: z.object({ ids, snapshot }) },
  putComment: { input: z.object({ threadId, draft: draftSchema, edit: receipt.optional() }), output: snapshot },
  dropComment: { input: z.object({ threadId, ...receipt.shape }), output: snapshot },
  /** The agent-only part of a message: marked artifacts + what the user changed since the last one. */
  compose: { input: z.object({ threadId, selected: ids, folder: cardId.nullable().optional(), locations: z.array(receipt.extend({ anchor: draftSchema.shape.anchor })).max(COMMENT_COUNT).optional() }), output: z.object({ text: z.string(), version: z.number(), comments }) },
  /** bb accepted the message: its changes are delivered. `selected` = what the agent works on now, `sequence` = the message in bb's events. */
  sent: { input: z.object({ threadId, version: z.int().nonnegative(), selected: ids, comments: comments.optional(), queueId: z.string().min(1).max(128).optional(), sequence: z.int().nonnegative().optional() }), output: snapshot },
});
export type Contract = typeof contract;
