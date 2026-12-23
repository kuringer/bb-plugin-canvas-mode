import { expect, type Locator, type Page, test } from "@playwright/test";
import type { Snapshot } from "../shared/model";

export async function start(page: Page, cards: Record<string, unknown>[]) {
  const threadId = `thr_${test.info().testId.slice(-12)}`;
  async function post<T>(path: string, input: object = {}) {
    const res = await page.request.post(`/api/${path}`, { data: { threadId, input } });
    expect(res.ok()).toBe(true);
    return await res.json() as T;
  }
  await post("rpc/open");
  for (const input of cards) expect(await post("tool/canvas_mode_create", input)).toMatchObject({ error: false });
  await post("idle");
  await page.addInitScript(() => { if (window === window.top) localStorage.setItem("canvas-mode.messages", "0"); });
  await page.goto(`/?t=${threadId}`);
  await expect(page.locator("article")).toHaveCount(cards.length);
  await page.waitForTimeout(500);
  const { artifacts } = await post<Snapshot>("rpc/canvas");
  return {
    idle: () => post("idle"),
    post,
    state: () => post<{ sent: { input: { text: string; visibility?: string }[] }[] }>("state"),
    update: async (index: number, patch: object) => {
      expect(await post("tool/canvas_mode_update", { id: artifacts[index]?.id, rev: 1, ...patch })).toMatchObject({ error: false });
    },
  };
}

export async function select(page: Page, el: Locator, phrase: string, frame?: Locator) {
  const [x, y, endX, endY] = await el.evaluate((e, q) => {
    const t = e.firstChild as Text, start = t.data.indexOf(q);
    const r = document.createRange();
    r.setStart(t, start);
    r.setEnd(t, start + q.length);
    const rects = Array.from(r.getClientRects()), a = rects[0], b = rects.at(-1);
    if (!a || !b) throw new Error("Missing range");
    return [a.left + 1, a.top + a.height / 2, b.right - 1, b.top + b.height / 2] as const;
  }, phrase);
  const [left, top, z] = frame ? await frame.evaluate((f) => {
    const r = f.getBoundingClientRect();
    return [r.left, r.top, r.width / f.clientWidth] as const;
  }) : [0, 0, 1] as const;
  await page.mouse.move(left + x * z, top + y * z);
  await page.mouse.down();
  await page.mouse.move(left + endX * z, top + endY * z, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByRole("dialog")).toContainText(`“${phrase}”`);
}

export const field = (page: Page) => page.getByPlaceholder("What should change here?");
export async function add(page: Page, label: string, comment: string) {
  await expect(page.getByRole("dialog")).toContainText(label);
  await field(page).fill(comment);
  await field(page).press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
}
export async function shot(page: Page, name: string) {
  const dir = process.env.SHOTS;
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` });
}
export const away = (page: Page) => page.locator(".react-flow__pane").click({ position: { x: 5, y: 300 } });

/** A small text card; `x` keeps the cards of 1 test apart. */
export const text = (name: string, x: number) => ({ name, text: `# ${name}`, x, y: 0, w: 260, h: 170 });
export const node = (page: Page, name: string) => page.locator(".react-flow__node", { hasText: name }).last();
/** The card as the server has it. */
export async function saved(a: Awaited<ReturnType<typeof start>>, title: string) {
  const c = (await a.post<Snapshot>("rpc/canvas")).artifacts.find((x) => x.title === title);
  if (!c) throw new Error(`no ${title}`);
  return c;
}
/** The user drags a card by its head. */
export async function drag(page: Page, name: string, dx: number, dy: number) {
  const b = await node(page, name).locator(".p-head").boundingBox();
  if (!b) throw new Error("no card");
  await page.mouse.move(b.x + 40, b.y + 8);
  await page.mouse.down();
  await page.mouse.move(b.x + 40 + dx, b.y + 8 + dy, { steps: 6 });
  await page.mouse.up();
}
export const undo = (page: Page) => page.keyboard.press("ControlOrMeta+z");
