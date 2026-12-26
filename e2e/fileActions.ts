// What the specs about files of the user share.
import type { Page } from "@playwright/test";
import type { Snapshot } from "../shared/model";
import type { Agent } from "./actions";

export type Made = { name: string; type?: string; w?: number; h?: number; bytes?: number };
/** Fires what the browser fires for files: `drop` on the element under the point, `paste` on the one with the focus. */
export const bring = (page: Page, how: "dragover" | "drop" | "paste", files: Made[], at = { x: 0, y: 0 }) => page.evaluate(async ({ how, files, at }) => {
  const data = new DataTransfer();
  for (const { name, type = "image/png", w = 0, h = 0, bytes = 4 } of files) {
    let body: BlobPart = new Uint8Array(bytes);
    if (w) {
      const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h });
      canvas.getContext("2d")?.fillRect(0, 0, w / 2, h);
      body = await new Promise<Blob>((done) => { canvas.toBlob((b) => done(b as Blob), type); });
    }
    data.items.add(new File([body], name, { type }));
  }
  const common = { bubbles: true, cancelable: true };
  const el = how === "paste" ? document.activeElement : document.elementFromPoint(at.x, at.y);
  const event = how === "paste" ? new ClipboardEvent("paste", { ...common, clipboardData: data }) : new DragEvent(how, { ...common, clientX: at.x, clientY: at.y, dataTransfer: data });
  el?.dispatchEvent(event);
  return event.defaultPrevented;
}, { how, files, at });
export const picture = (name = "shot.png"): Made => ({ name, w: 300, h: 200 });
export const cardsOf = async (agent: Agent) => (await agent.post<Snapshot>("rpc/canvas")).artifacts;
/** Uploads wait for the call of what it returns. */
export async function hold(page: Page) {
  let release = () => {};
  const wait = new Promise<void>((done) => { release = done; });
  await page.route("**/api/upload?*", async (route) => { await wait; await route.continue().catch(() => {}); });
  return () => release();
}
export const note = (page: Page) => page.locator(".p-notice");
