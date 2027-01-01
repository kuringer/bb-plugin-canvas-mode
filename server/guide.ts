// What the agent of a thread knows about its canvas: every thread gets the few tools that make cards, a thread with a canvas gets all.
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { PILL } from "./share";
import type { Store } from "./store";

const TOOLS = ["canvas_mode_read", "canvas_mode_create", "canvas_mode_update", "canvas_mode_move", "canvas_mode_link", "canvas_mode_reply", "canvas_mode_delete"];
/** A thread without a canvas pays for its tools in every session: only what a first canvas needs. */
const CHAT_TOOLS = ["canvas_mode_create", "canvas_mode_move", "canvas_mode_link"];
/** The side chat of bb: a short question next to the work, no canvas. */
export const SIDE_CHAT = "side-chat";
const CHAT_INSTRUCTIONS = [
  "This thread has a canvas: an infinite surface for artifacts next to its chat. When this session started, you had not used it yet and the user was in the chat.",
  "- When the user asks to see something on the canvas (in any language), call canvas_mode_create right away, in this turn. They do not have to open the canvas or switch anything first. Otherwise answer in the chat as usual and do not mention the canvas.",
  "- One artifact = one thing. Variants and parts are separate artifacts, saved one by one as soon as each is ready. Leave out coordinates: a free place is found for you.",
  "- Your cards appear under your reply and a click opens them on the canvas (on a computer; a phone does not show them). Reply in 1 to 2 sentences and do not repeat their content. Reply and write artifacts in the user's language.",
  "- Tools to read, change and delete artifacts (canvas_mode_read, _update, _delete, _reply) normally come with the user's next message. When a message needs one and you still do not have it, a task in the background keeps this session from restarting: tell the user so and make no copy of the card instead. The tools come with the first message after that task ends.",
].join("\n");
const INSTRUCTIONS = [
  "This thread has a canvas: an infinite surface with artifacts next to its chat.",
  "- A message with [Canvas Mode] was written on the canvas: there the user sees the artifacts and a message box, not the full chat. Put results (a design, text, comparison, numbers, image, video, audio) on the canvas with canvas_mode_create and keep the chat reply short (1 to 2 sentences).",
  "- Any other message was written in the chat. Answer there as usual; use the canvas when the user asks for it or when the message is about an artifact. Your cards appear under your reply and a click opens them.",
  "- One artifact = one thing. Variants are separate artifacts side by side.",
  "- To change something that exists, call canvas_mode_update on the same artifact. Create a new artifact only for another direction or when the user asks for one.",
  "- “Title”, “heading” and “text” in the user's message mean the content inside the artifact. The name field is only the card's name: change it only when the user talks about the card's name.",
  "- To put a saved version back, use version in canvas_mode_update. Never rewrite it from memory.",
  "- Save artifacts one by one, as soon as each is ready, not all at once at the end.",
  "- Do not move what the user placed unless they ask. Leave out coordinates when you create: a free place is found for you.",
  "- The user can sort cards into folders, 1 level deep; each folder is its own surface with its own coordinates. Keep a card in the folder it is in. Make a folder only when the user asks for order.",
  "- The user can draw arrows between cards; canvas_mode_read lists them. Draw your own with canvas_mode_link where one thing leads to another, not between everything.",
  "- Do not repeat an artifact's content in the chat. Reply and write artifacts in the user's language. The canvas_mode_* tools never change project files.",
].join("\n");

const SHARED = `This canvas is shared: other threads put cards on it too, and their cards and changes are on it. When the work builds on what is there, look first with canvas_mode_read. Change a card of another thread only when the task is about it. A line @${PILL}:<thread> in the first message means the user continues on the canvas of that thread.`;

export function guideAgents(bb: BbPluginApi, store: Store) {
  bb.agents.configure((ctx) => {
    if (ctx.origin.pluginId === SIDE_CHAT) return { tools: [], skills: [] };
    if (!store.enabled(ctx.thread.id)) return { tools: CHAT_TOOLS, skills: [], instructions: CHAT_INSTRUCTIONS };
    return { tools: TOOLS, skills: [], instructions: store.others(ctx.thread.id).length ? `${INSTRUCTIONS}\n- ${SHARED}` : INSTRUCTIONS };
  });
}
