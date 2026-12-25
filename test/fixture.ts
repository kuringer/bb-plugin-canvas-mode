// The browser harness also imports host.ts, so only this wrapper depends on Vitest.
import { onTestFinished } from "vitest";
import { type CanvasHost, canvasHost } from "./host";

export { type CanvasHost, PNG, T } from "./host";

export async function host(opts?: Parameters<typeof canvasHost>[0]) {
  const h = await canvasHost(opts);
  onTestFinished(() => h.harness.lifecycle.dispose());
  return h;
}

export async function card(h: CanvasHost, name: string, input: Record<string, unknown> = { text: name }) {
  const { text, error } = await h.tool("canvas_mode_create", { name, ...input });
  const id = /^Created: (\w+)/.exec(text)?.[1];
  if (error || !id) throw new Error(`Could not create card: ${text}`);
  return id;
}
