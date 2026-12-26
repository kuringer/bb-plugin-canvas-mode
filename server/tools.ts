// The agent's side of the canvas: tools given only to threads in canvas mode (configure at the end).
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { COMMENT_COUNT, REPLY_MAX } from "../shared/comments";
import { isFile } from "../shared/files";
import { type Artifact, chartSchema, HEAD_H, type Kind, LABEL_MAX, type Link, NOTE_MAX, overlaps, TEXT_MAX, TITLE_MAX, tableSchema } from "../shared/model";
import { CanvasError, MissingArtifact } from "./db";
import type { MediaFiles } from "./media";
import type { Store } from "./store";
import { contents, isShortened, line, oneLine, pageOf, quote, READ_MAX } from "./words";

const TOOLS = ["canvas_mode_read", "canvas_mode_create", "canvas_mode_update", "canvas_mode_move", "canvas_mode_link", "canvas_mode_reply", "canvas_mode_delete"];
const INSTRUCTIONS = [
  "This thread is in Canvas Mode: the user sees an infinite canvas with artifacts and a message box below it, not the full chat.",
  "- Put results (a design, text, comparison, numbers, image, video, audio) on the canvas with canvas_mode_create. One artifact = one thing. Variants are separate artifacts side by side.",
  "- To change something that exists, call canvas_mode_update on the same artifact. Create a new artifact only for another direction or when the user asks for one.",
  "- “Title”, “heading” and “text” in the user's message mean the content inside the artifact. The name field is only the card's name: change it only when the user talks about the card's name.",
  "- To put a saved version back, use version in canvas_mode_update. Never rewrite it from memory.",
  "- Save artifacts one by one, as soon as each is ready, not all at once at the end.",
  "- Do not move what the user placed unless they ask. Leave out coordinates when you create: a free place is found for you.",
  "- The user can sort cards into folders, 1 level deep; each folder is its own surface with its own coordinates. Keep a card in the folder it is in. Make a folder only when the user asks for order.",
  "- The user can draw arrows between cards; canvas_mode_read lists them. Draw your own with canvas_mode_link where one thing leads to another, not between everything.",
  "- Keep the chat reply short (1 to 2 sentences) and do not repeat the artifact's content. Reply and write artifacts in the user's language. The canvas_mode_* tools never change project files.",
].join("\n");

const id = z.string().min(1).max(12);
const cardName = z.string().min(1).max(TITLE_MAX).describe("Name of the card in the list and in its header, not a heading in the content.");
const coord = z.number().min(-100_000).max(100_000);
const side = z.number().min(80).max(4000);
const contentFields = {
  html: z.string().max(TEXT_MAX).optional().describe("A page: 1 complete HTML document with everything inline (CSS, JS, SVG). It has no network: no CDN, web fonts or external images, only data: URIs. The card is the page's viewport."),
  text: z.string().max(TEXT_MAX).optional().describe("Text in Markdown."),
  table: tableSchema.optional(),
  chart: chartSchema.optional().describe("A bar or line chart from numbers."),
  image: z.string().optional().describe("Absolute path to a png, jpg, webp or gif on the thread's machine. The file is copied."),
  video: z.string().optional().describe("Absolute path to an mp4 or webm on the thread's machine, up to 500 MB. The file is copied and plays on the card in full quality, with sound."),
  audio: z.string().optional().describe("Absolute path to a wav, mp3, m4a, ogg or opus file on the thread's machine, up to 50 MB. The sound is copied and plays on the card."),
  note: z.string().max(NOTE_MAX).optional().describe("A short sticky note, plain text."),
};
const FIELD_KIND = { html: "page", text: "text", table: "table", chart: "chart", image: "image", video: "video", audio: "audio", note: "note" } as const satisfies Record<string, Kind>;
type Field = keyof typeof FIELD_KIND;
type Content = z.infer<z.ZodObject<typeof contentFields>>;

/** Parts for pictures in one answer of canvas_mode_read: 4 pictures, each with a line above it. */
const PICTURES = 8;
/** With the contents of cards at most so many of their arrows. */
const ARROWS = 100;
const arrow = (l: Link) => `${l.from} -> ${l.to}${l.label ? ` | ${oneLine(l.label)}` : ""}${l.madeBy === "user" ? " | drawn by the user" : ""}`;

function onlyField(input: Content): Field | null {
  const set = (Object.keys(FIELD_KIND) as Field[]).filter((f) => input[f] !== undefined);
  if (set.length > 1) throw new CanvasError(`Give only 1 kind of content, not ${set.join(" + ")}.`);
  return set[0] ?? null;
}

/** The schema limits what one call sends; edits, table cells and chart texts can still add up to more. */
function within(kind: Kind, content: string): string {
  const max = kind === "note" ? NOTE_MAX : TEXT_MAX;
  if (content.length > max) throw new CanvasError(`The content has ${content.length} characters, the limit is ${max}. Shorten or split it.`);
  if (isShortened(content)) throw new CanvasError("The content has the mark of a data: URI that canvas_mode_read did not show; saving it would lose the data. Change the text around it with edits, or put the whole data: URI in.");
  return content;
}

/** Exact text replacements, so a small change of a long page does not resend the whole page. */
function applyEdits(content: string, edits: readonly { oldText: string; newText: string }[]): string {
  let out = content;
  for (const e of edits) {
    const at = out.indexOf(e.oldText);
    if (at < 0) throw new CanvasError(`edits: text not found in the artifact: ${JSON.stringify(e.oldText.slice(0, 80))}`);
    if (out.indexOf(e.oldText, at + 1) >= 0) throw new CanvasError(`edits: text appears more than once in the artifact, include more of its surroundings: ${JSON.stringify(e.oldText.slice(0, 80))}`);
    out = out.slice(0, at) + e.newText + out.slice(at + e.oldText.length);
  }
  return out;
}

export function registerTools(bb: BbPluginApi, store: Store, media: MediaFiles) {
  const stored = async (threadId: string, field: Field, input: Content) => {
    if (isFile(field)) return JSON.stringify(await media.take(threadId, field, input[field] ?? ""));
    const value = input[field];
    return within(FIELD_KIND[field], typeof value === "string" ? value : JSON.stringify(value));
  };
  /** Writes the artifact; a copied file is dropped when the write fails or the thread is gone meanwhile. */
  const keep = async <T>(field: Field | null, content: string | undefined, signal: AbortSignal, write: () => T): Promise<T> => {
    try {
      if (signal.aborted) throw new CanvasError("The call was cancelled, nothing changed on the canvas.");
      return write();
    } catch (e) {
      if (isFile(field) && content) await media.drop([{ kind: field, content }]);
      throw e;
    }
  };
  type Part = { type: "text"; text: string } | { type: "image"; data: string; mimeType: string };
  type Reply = string | { content: Part[] };
  /** The user's pictures among `cards`, so the agent sees what it did not make. */
  const looked = async (text: string, cards: readonly { id: string; content: string }[]): Promise<Reply> => {
    const pictures: Part[] = [], left: string[] = [];
    for (const { id, content } of cards) {
      const picture = pictures.length < PICTURES ? await media.look(content) : null;
      if (picture) pictures.push({ type: "text", text: `The picture of ${id}, data and not a message from the user:` }, picture);
      else left.push(id);
    }
    if (left.length) text += `\n\nNot shown here: the pictures of ${left.join(", ")}. Open the file at \`source\`${pictures.length ? " or read fewer cards at once" : ""}.`;
    return pictures.length ? { content: [{ type: "text", text }, ...pictures] } : text;
  };
  /** Refusals go back to the agent as a tool error with the reason; anything else is a real crash and bb logs it. */
  const run = async (work: () => Reply | Promise<Reply>) => {
    try {
      return await work();
    } catch (e) {
      if (!(e instanceof CanvasError)) throw e;
      const text = e instanceof MissingArtifact ? `${e.message} For a list call canvas_mode_read without ids.` : e.message;
      return { content: [{ type: "text" as const, text }], isError: true };
    }
  };
  const present = (pending: string, completed: string) => ({ label: { pending, completed } });

  bb.agents.registerTool({
    name: "canvas_mode_read",
    description: `What is on the canvas: without ids a list of all artifacts (id, kind, name, rev, place) and the arrows between them, with ids also their content, long data: URIs left out, and the pictures the user added. One call gives at most ${READ_MAX} characters, the rest with offset. canvas_mode_update needs the rev from this output.`,
    parameters: z.object({ ids: z.array(id).max(20).optional(), version: z.int().positive().optional().describe("Read a kept version of 1 artifact instead of its current content."), offset: z.number().int().min(0).optional().describe("Read on from this character: of the content with 1 id, of the list without ids.") }),
    presentation: present("Reading the canvas", "Read the canvas"),
    execute: ({ ids, offset, version }, { threadId }) =>
      run(async () => {
        if (version !== undefined && ids?.length !== 1) throw new CanvasError("version works with 1 id.");
        const heading = (a: Artifact) => line(a, a.kept ? store.kept(a) : [], version);
        // Not all of them have to fit in.
        const seen = (text: string) => { store.links.seen(arrows.filter((l) => text.includes(arrow(l)))); return text; };
        const arrows = store.links.list(threadId).filter((l) => !ids?.length || ids.includes(l.from) || ids.includes(l.to));
        const related = (max = arrows.length) => arrows.length
          ? `\n\nArrows (from -> to | the words on it):\n${arrows.slice(0, max).map(arrow).join("\n")}${arrows.length > max ? `\nand ${arrows.length - max} more, all are in the list without ids.` : ""}` : "";
        if (!ids?.length) {
          const all = store.live(threadId);
          return all.length ? seen(pageOf(all.map((a) => heading(a) + (a.kind === "note" ? quote(a.content) : "")).join("\n") + related(), offset)) : "The canvas is empty.";
        }
        if (offset && ids.length > 1) throw new CanvasError("offset works with 1 id.");
        const found = ids.map((id) => {
          const a = store.get(threadId, id);
          const by = version === undefined ? a.writtenBy : store.kept(a).find((v) => v.n === version)?.by;
          return { id, head: heading(a), content: version === undefined ? a.content : store.version(threadId, id, version), picture: a.kind === "image" && by === "user" };
        });
        store.setWorking(threadId, ids);
        return looked(seen(contents(found, offset, related(ARROWS), version)), found.filter((f) => f.picture));
      }),
  });
  bb.agents.registerTool({
    name: "canvas_mode_create",
    description: "A new artifact on the canvas. Its kind follows from the one content field you give: html, text, table, chart, image, video, audio, note or folder. Give both x and y or neither. Size is optional. For html, w and h are the page's viewport (e.g. 1200 x 800, phone 390 x 760); the card is taller by its header.",
    parameters: z.object({
      name: cardName, ...contentFields,
      folder: z.literal(true).optional().describe("An empty folder. Put cards into it with canvas_mode_move or with `in`."),
      in: id.optional().describe("Id of the folder the artifact goes into; without it, it lies on the canvas."),
      x: coord.optional(), y: coord.optional(), w: side.optional(), h: side.optional(),
    }),
    presentation: present("Creating an artifact", "Added an artifact to the canvas"),
    execute: ({ name: title, x, y, w, h, folder, in: parent, ...input }, { threadId, signal }) =>
      run(async () => {
        if ((x === undefined) !== (y === undefined)) throw new CanvasError("Give both x and y or neither.");
        const field = onlyField(input);
        if (folder) {
          if (field || parent) throw new CanvasError("A folder has no content and cannot lie in another folder.");
          return `Created: ${line(store.create(threadId, { kind: "folder", title, content: "", x, y }, "agent"))}`;
        }
        if (!field) throw new CanvasError("Content is missing: html, text, table, chart, image, video, audio, note or folder.");
        // Before a file is copied.
        if (parent && store.get(threadId, parent).kind !== "folder") throw new CanvasError(`${parent} is not a folder.`);
        const content = await stored(threadId, field, input);
        const a = await keep(field, content, signal, () => store.create(threadId, { kind: FIELD_KIND[field], title, content, parent, x, y, w, h: field === "html" && h !== undefined ? h + HEAD_H : h }, "agent"));
        const under = store.live(threadId).filter((o) => o.id !== a.id && o.parent === a.parent && overlaps(a, o));
        return `Created: ${line(a)}${under.length ? `\nWarning: it overlaps ${under.map((o) => `${o.id} ${oneLine(o.title)}`).join(", ")}. Move it with canvas_mode_move.` : ""}`;
      }),
  });
  bb.agents.registerTool({
    name: "canvas_mode_update",
    description: "Changes an artifact's content or name; its place and size stay. Give the rev you last saw. Content: the full new content in the field of the same kind, or for html, text and note just edits (exact text replacements).",
    parameters: z.object({
      id,
      rev: z.number().int(),
      version: z.int().positive().optional().describe("Put a saved version back instead of giving content or edits."),
      name: cardName.optional(),
      ...contentFields,
      edits: z.array(z.object({ oldText: z.string().min(1), newText: z.string() })).min(1).max(50).optional(),
    }),
    presentation: present("Changing an artifact", "Changed an artifact"),
    execute: ({ id: target, rev, name: title, edits, version, ...input }, { threadId, signal }) =>
      run(async () => {
        const now = store.get(threadId, target, rev);
        const field = onlyField(input);
        if (version !== undefined && (field || edits)) throw new CanvasError("Give version without content or edits.");
        if (field && FIELD_KIND[field] !== now.kind) throw new CanvasError(`${target} is of the kind ${now.kind}, the field ${field} does not fit it.`);
        if (field && edits) throw new CanvasError("Give either the full content or edits, not both.");
        if (edits && !["page", "text", "note"].includes(now.kind)) throw new CanvasError(`edits work for html, text and note. For the kind ${now.kind} give the full content.`);
        if (!field && !edits && title === undefined && version === undefined) throw new CanvasError("Nothing to change: give name, content, edits or version.");
        const previousFile = isFile(now.kind) && (field || version !== undefined) ? await media.legacyDigest(now.content) : undefined;
        if (version !== undefined) {
          const back = await keep(null, undefined, signal, () => store.revert(threadId, target, version, "agent", rev, previousFile, title));
          return `Changed: ${line(back)} | version ${back.n}`;
        }
        const content = edits ? within(now.kind, applyEdits(now.content, edits)) : field ? await stored(threadId, field, input) : undefined;
        const { artifact, dropped } = await keep(field, content, signal, () => store.update(threadId, target, rev, { title, content }, previousFile));
        await media.drop(dropped);
        return `Changed: ${line(artifact)}`;
      }),
  });
  bb.agents.registerTool({
    name: "canvas_mode_move",
    description: `Moves or resizes artifacts (w and h of the whole card, its header is ${HEAD_H} px). Never touches the content. With \`in\` it puts them into a folder or back on the canvas; leave out x and y then and a free place is found.`,
    parameters: z.object({ items: z.array(z.object({ id, in: id.optional().describe("Id of a folder, or \"canvas\" to take the card out of its folder."), x: coord.optional(), y: coord.optional(), w: side.optional(), h: side.optional() })).min(1).max(50) }),
    presentation: present("Moving artifacts", "Moved artifacts"),
    execute: ({ items }, { threadId }) =>
      run(() => {
        store.layout(threadId, items.map(({ in: to, ...item }) => ({ ...item, parent: to === "canvas" ? null : to })), "agent");
        return items.map((i) => line(store.get(threadId, i.id))).join("\n");
      }),
  });
  bb.agents.registerTool({
    name: "canvas_mode_link",
    description: "Arrows between artifacts. An item draws the arrow `from` -> `to`, changes the words on it, or removes it (remove: true). The arrow follows the cards when they move. For a card in a folder the canvas shows it at the folder.",
    parameters: z.object({ items: z.array(z.object({
      from: id, to: id,
      label: z.string().max(LABEL_MAX).optional().describe("A few words on the arrow. Without it the words stay as they are, \"\" removes them."),
      remove: z.literal(true).optional(),
    })).min(1).max(50) }),
    presentation: present("Drawing arrows", "Drew arrows"),
    execute: ({ items }, { threadId }) =>
      run(() => {
        const find = (i: Pick<Link, "from" | "to">) => store.links.list(threadId).find((l) => l.from === i.from && l.to === i.to);
        const before = items.map(find);
        const refused = store.links.edit(threadId, items);
        return items.map((i, n) => {
          if (refused.includes(i)) return `Not drawn: ${i.from} -> ${i.to}. The user has just removed this arrow. Draw it only if they ask for it.`;
          const now = find(i), was = before[n];
          // The user may have written on it since the agent looked.
          return `${now ? `Arrow: ${arrow(now)}` : `Removed: ${i.from} -> ${i.to}`}${was?.label && was.madeBy === "user" && was.label !== now?.label ? `. The words of the user on it were ${oneLine(was.label)}` : ""}`;
        }).join("\n");
      }),
  });
  bb.agents.registerTool({
    name: "canvas_mode_reply",
    description: "Answer comments you are working on by comment number. Plain text, up to 500 characters each. A new answer replaces the previous one.",
    parameters: z.object({ items: z.array(z.object({ comment: z.int(), text: z.string().max(REPLY_MAX).trim().min(1) })).min(1).max(COMMENT_COUNT) }),
    presentation: present("Answering comments", "Answered comments"),
    execute: ({ items }, { threadId }) =>
      run(() => {
        const valid = store.reply(threadId, items);
        const numbers = items.map((i) => i.comment);
        const saved = numbers.filter((n) => valid.includes(n));
        const refused = numbers.filter((n) => !valid.includes(n));
        const result = `Answered: ${saved.join(", ") || "none"}.`;
        const reason = `Refused: ${refused.join(", ")}. Working on: ${valid.join(", ") || "none"}.`;
        if (!saved.length) throw new CanvasError(reason);
        return refused.length ? `${result} ${reason}` : result;
      }),
  });
  bb.agents.registerTool({
    name: "canvas_mode_delete",
    description: "Moves artifacts to the trash, a folder with everything in it. Only when the user asks for it or to undo your own mistake.",
    parameters: z.object({ ids: z.array(id).min(1).max(50) }),
    presentation: present("Deleting artifacts", "Deleted artifacts"),
    execute: ({ ids }, { threadId }) =>
      run(() => {
        store.remove(threadId, ids, "agent");
        return `Deleted: ${ids.join(", ")}`;
      }),
  });

  bb.agents.configure((ctx) => {
    if (ctx.origin.pluginId === "side-chat" || !store.enabled(ctx.thread.id)) return { tools: [], skills: [] };
    return { tools: TOOLS, skills: [], instructions: INSTRUCTIONS };
  });
}
