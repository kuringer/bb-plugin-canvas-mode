// Validate requests from the canvas page and the replies it gets from the server.
import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { COMMENT_COUNT, commentSchema, draftSchema } from "./comments";
import { KINDS, LABEL_MAX, type Listed, type News, NOTE_MAX, type Shareable, type Snapshot, TITLE_MAX, type Trashed, type Turn, type Version } from "./model";

const threadId = z.string().min(1).max(64);
/** Cards in 1 call: "Select all" and "Empty trash" send everything at once. */
const MANY = 5000;
/** The server looks for a free place for each of these. */
const PLACED = 500;
const ids = z.array(z.string().max(12)).max(MANY);
const actor = z.enum(["agent", "user"]);
const author = z.enum(["user", "agent", "both"]);
const n = z.int().positive();
const artifact = z.object({
  id: z.string(), kind: z.enum(KINDS), title: z.string(), content: z.string(), parent: z.string().nullable(), rev: z.number(),
  x: z.number(), y: z.number(), w: z.number(), h: z.number(), placedBy: actor, createdBy: actor, writtenBy: author, n, kept: z.int().nonnegative(),
});
const receipt = z.object({ id: z.int().positive(), seq: z.int().positive() });
const comments = z.array(z.int().positive()).max(COMMENT_COUNT);
/** Every call that answers with the canvas. `known` = `<id>:<rev>` of the cards the page already has: their content stays home. */
const canvas = z.object({ threadId, known: z.array(z.string().max(32)).optional() });
const snapshot = z.object({ same: z.array(z.string()).optional(), canvas: z.string(), others: z.array(z.string()).optional(), comments: z.array(commentSchema).max(COMMENT_COUNT * 2), version: z.number(), artifacts: z.array(artifact), links: z.array(z.object({ from: z.string(), to: z.string(), label: z.string(), madeBy: actor })), working: z.array(z.string()), trashed: z.number() }) satisfies z.ZodType<Snapshot>;
const version = z.object({ version: z.number() });
const at = z.number().finite();
const cardId = z.string().min(1).max(12);
const saved = z.object({ n, at, by: author }) satisfies z.ZodType<Version>;
const news = z.object({ at, state: z.enum(["new", "changed", "seen"]) }) satisfies z.ZodType<News>;
const trashed = z.object({ artifact, count: z.number(), from: z.string().nullable() }) satisfies z.ZodType<Trashed>;

const turn = z.object({ after: z.number(), until: z.number().nullable(), cards: z.array(z.object({ id: z.string(), rev: z.number(), title: z.string(), isNew: z.boolean() })) }) satisfies z.ZodType<Turn>;
const listed = z.object({
  canvas: z.string(), also: z.array(z.string()).optional(), threadId: z.string(), /** null = bb has no such thread. */ title: z.string().nullable(), archived: z.boolean(), at,
  cards: z.array(z.object({ id: z.string(), name: z.string() })), covers: z.array(z.object({ id: z.string(), rev: z.number() })),
}) satisfies z.ZodType<Listed>;

const shareable = z.object({ threadId: z.string(), canvas: z.string(), title: z.string(), archived: z.boolean(), cards: z.number(), mentioned: z.boolean() }) satisfies z.ZodType<Shareable>;

/** The page with all canvases reads them again. */
export const LIST_TAG = "list";
/** The chat reads the canvas of a thread again when it changes or a turn ends. */
export const chatTag = (thread: string) => `chat:${thread}`;

export const contract = defineRpcContract({
  /** The user opened the canvas: like `canvas`, but first compares the waiting messages with bb. */
  open: { input: canvas, output: snapshot },
  canvas: { input: canvas, output: snapshot },
  /** Every canvas with a card on it, the last changed first. Without contents: `covers` = the cards to show, for `cards`. */
  list: { input: z.object({}), output: z.array(listed), tags: () => [LIST_TAG] },
  /** For the switch in the header and the thread list: how many cards each thread has. */
  counts: { input: z.object({ keys: z.array(threadId).max(MANY) }), output: z.record(z.string(), z.number()), keyTags: (thread) => [chatTag(thread)] },
  /** For the chat: what each turn made or changed. */
  turns: { input: z.object({ threadId }), output: z.array(turn), tags: (input) => [chatTag(input.threadId)] },
  /** For the chat: the content of the cards it shows, also from the trash: a card that comes back from there has the same `rev`. No tag: a new `rev` is a new question, a move of a card is not. */
  cards: { input: z.object({ threadId, cards: z.array(z.object({ id: cardId, rev: z.number() })).max(4) }), output: z.array(artifact) },
  /** For the strip of cards: what is new for the user. `seen` = what they have just looked at. */
  news: { input: z.object({ threadId, seen: z.array(z.object({ id: cardId, at })).max(MANY).optional() }), output: z.record(z.string(), news) },
  versions: { input: z.object({ threadId, id: cardId }), output: z.array(saved) },
  version: { input: z.object({ threadId, id: cardId, n }), output: z.object({ content: z.string() }) },
  revert: { input: canvas.extend({ id: cardId, n, rev: z.int().optional() }), output: snapshot },
  layout: { input: z.object({ threadId, items: z.array(z.object({ id: z.string(), x: at.optional(), y: at.optional(), w: at.optional(), h: at.optional() })).max(MANY) }), output: version },
  addNote: { input: z.object({ threadId, text: z.string().max(NOTE_MAX), x: at, y: at, parent: cardId.nullable().optional() }), output: artifact },
  /** A file the page has uploaded (`POST /upload`) becomes a card. */
  addFile: {
    input: canvas.extend({ parent: cardId.nullable(), upload: z.uuid(), name: z.string().max(255), size: z.int().nonnegative(), pixels: z.object({ w: z.int().positive(), h: z.int().positive() }).optional(), x: at, y: at, w: at, h: at }),
    output: z.object({ id: cardId, snapshot }),
  },
  saveNote: { input: z.object({ threadId, id: z.string(), baseRev: z.number(), text: z.string().max(NOTE_MAX) }), output: artifact },
  remove: { input: canvas.extend({ ids }), output: snapshot },
  restore: { input: canvas.extend({ ids }), output: snapshot },
  /** Puts cards on a surface: a folder or the canvas (`parent` null). Without x and y the server finds a free place. */
  arrange: { input: canvas.extend({ items: z.array(z.object({ id: cardId, parent: cardId.nullable(), x: at.optional(), y: at.optional() })).min(1).max(PLACED) }), output: snapshot },
  /** A new folder on the canvas with these cards; without cards an empty one at x, y. */
  group: { input: canvas.extend({ ids: ids.max(PLACED), x: at.optional(), y: at.optional() }), output: z.object({ id: z.string(), snapshot }) },
  /** Puts the cards of a folder back on the canvas and deletes the folder. */
  ungroup: { input: canvas.extend({ id: cardId }), output: snapshot },
  /** Undo Take apart, including the former positions of the surviving cards. */
  regroup: { input: canvas.extend({ id: cardId, items: z.array(z.object({ id: cardId, x: at, y: at })).max(MANY) }), output: snapshot },
  rename: { input: canvas.extend({ id: cardId, title: z.string().trim().min(1).max(TITLE_MAX) }), output: snapshot },
  /** Draws an arrow or changes the words on it. */
  link: { input: canvas.extend({ links: z.array(z.object({ from: cardId, to: cardId, label: z.string().max(LABEL_MAX) })).max(MANY) }), output: snapshot },
  unlink: { input: canvas.extend({ links: z.array(z.object({ from: cardId, to: cardId })).max(MANY) }), output: snapshot },
  /** The canvases of other threads this one can join, the most likely first. */
  shareable: { input: z.object({ threadId }), output: z.array(shareable) },
  /** From now on the thread has the canvas of the thread `withId`. Its own cards go there too. */
  share: { input: canvas.extend({ withId: threadId, canvas: z.string().optional(), to: z.string().optional(), moves: z.boolean().optional() }), output: snapshot },
  /** The thread starts an empty canvas, the cards stay with the other threads. */
  leave: { input: canvas.extend({ canvas: z.string().optional() }), output: snapshot },
  trash: { input: z.object({ threadId }), output: z.array(trashed) },
  /** Deletes for good everything the user saw in the trash. `ids` back = with the cards of the folders. */
  purge: { input: canvas.extend({ ids }), output: z.object({ ids, snapshot }) },
  putComment: { input: canvas.extend({ draft: draftSchema, edit: receipt.extend({ isReply: z.boolean().optional() }).optional() }), output: snapshot },
  seenComment: { input: canvas.extend({ ...receipt.shape }), output: snapshot },
  dropComment: { input: canvas.extend({ ...receipt.shape }), output: snapshot },
  /** The agent-only part of a message: marked artifacts + what the user changed since the last one. */
  compose: { input: z.object({ threadId, selected: ids, folder: cardId.nullable().optional(), viewing: z.object({ id: cardId, n: z.int() }).optional(), locations: z.array(receipt.extend({ anchor: draftSchema.shape.anchor })).max(COMMENT_COUNT).optional() }), output: z.object({ text: z.string(), visible: z.string(), version: z.number(), comments }) },
  /** bb accepted the message: its changes are delivered. `selected` = what the agent works on now, `sequence` = the message in bb's events. */
  sent: { input: canvas.extend({ version: z.int().nonnegative(), selected: ids, comments: comments.optional(), queueId: z.string().min(1).max(128).optional(), sequence: z.int().nonnegative().optional() }), output: snapshot },
});
export type Contract = typeof contract;
