// What the specs share: a canvas of its own for every test, the test in the role of the agent, and the hands of the user.
import { expect, type Locator, type Page, test } from "@playwright/test";
import type { Snapshot } from "../shared/model";

type Sent = { input: { text: string; visibility?: string }[] };
export type Agent = Awaited<ReturnType<typeof start>>;

/** With cards the canvas opens over them, with the messages closed. Without cards it opens empty. `more` = of the address, like "&nav". */
export async function start(page: Page, cards: Record<string, unknown>[] = [], more = "") {
  const threadId = `thr_${test.info().testId.slice(-12)}${test.info().retry}`;
  async function post<T>(path: string, input: object = {}) {
    const res = await page.request.post(`/api/${path}`, { data: { threadId, input } });
    expect(res.ok()).toBe(true);
    return await res.json() as T;
  }
  async function tool(name: string, input: object) {
    const r = await post<{ text: string; error: boolean }>(`tool/${name}`, input);
    expect(r.error, r.text).toBe(false);
    return r.text;
  }
  const idle = () => post("idle");
  const state = () => post<{ sent: Sent[] }>("state");
  if (cards.length) {
    await post("rpc/open");
    for (const input of cards) await tool("canvas_mode_create", input);
    await idle();
    await page.addInitScript(() => { if (window === window.top) localStorage.setItem("canvas-mode.messages", "0"); });
  }
  await page.goto(`/?t=${threadId}${more}`);
  if (cards.length) {
    await expect(page.locator("article")).toHaveCount(cards.length);
    await settled(page);
  } else await expect(page.getByText("The canvas is empty")).toBeVisible();
  const { artifacts } = await post<Snapshot>("rpc/canvas");
  return {
    post,
    tool,
    idle,
    state,
    cancel: (queueId: string) => post(`cancel/${queueId}`),
    /** The first change of a card from `cards`. */
    update: (index: number, patch: object) => tool("canvas_mode_update", { id: artifacts[index]?.id, rev: 1, ...patch }),
    /** The user sends a message. `context` = what the agent gets with it. */
    say: async (text: string) => {
      await page.getByLabel("Message", { exact: true }).fill(text);
      await page.getByRole("button", { name: "Send" }).click();
      await expect(page.getByLabel("Message", { exact: true })).toHaveValue("");
      const last = (await state()).sent.at(-1);
      return { text: last?.input[0]?.text, context: last?.input.find((i) => i.visibility === "agent-only")?.text ?? "" };
    },
  };
}

/** The view moves to new cards with an animation; a drag that starts during it ends elsewhere. */
export async function settled(page: Page) {
  await expect(nodes(page).first()).toBeVisible();
  await page.locator(".react-flow__viewport").evaluate(async (view: HTMLElement) => {
    // The animation starts a few frames after the cards are drawn.
    for (let still = 0, old = ""; still < 10; old = view.style.transform) {
      await new Promise(requestAnimationFrame);
      still = view.style.transform === old ? still + 1 : 0;
    }
  });
}

export const view = (page: Page) => page.locator(".react-flow__viewport").evaluate((el) => {
  const { a: zoom, e: x, f: y } = new DOMMatrix(getComputedStyle(el).transform);
  return { x, y, zoom };
});
export const painted = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

/** Every card and folder. */
export const nodes = (page: Page) => page.locator(".react-flow__node");
export const card = (page: Page, name: string) => page.locator(".react-flow__node", { hasText: name });
/** The card itself, not a folder that shows it: folders are drawn first. */
export const node = (page: Page, name: string) => card(page, name).last();
export const folder = (page: Page) => page.locator(".react-flow__node-folder");
export const flap = (page: Page) => page.locator(".p-folder-flap");
export const idOf = async (page: Page, name: string) => (await card(page, name).getAttribute("data-id")) ?? "";
export const srcdoc = (page: Page, name: string) => card(page, name).locator("iframe").getAttribute("srcdoc");
/** Whole pixels, as the server stores them. */
export const placeOf = (page: Page, name: string) => card(page, name).evaluate((e) => ((e as HTMLElement).style.transform.match(/-?[\d.]+/g) ?? []).map((n) => Math.round(Number(n))));
export async function box(el: Locator) {
  const b = await el.boundingBox();
  if (!b) throw new Error("not on the screen");
  return b;
}
export const center = async (el: Locator) => {
  const b = await box(el);
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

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
  // Transitions jump to their end.
  if (dir) await page.screenshot({ path: `${dir}/${name}.png`, animations: "disabled" });
}
export const away = (page: Page) => page.locator(".react-flow__pane").click({ position: { x: 5, y: 300 } });

/** A small text card; `x` keeps the cards of 1 test apart. */
export const text = (name: string, x: number) => ({ name, text: `# ${name}`, x, y: 0, w: 260, h: 170 });
/** The card as the server has it. */
export async function saved(a: Agent, title: string) {
  const c = (await a.post<Snapshot>("rpc/canvas")).artifacts.find((x) => x.title === title);
  if (!c) throw new Error(`no ${title}`);
  return c;
}
/** The user drags a card by its head. */
export async function drag(page: Page, name: string, dx: number, dy: number) {
  const b = await box(node(page, name).locator(".p-head"));
  await page.mouse.move(b.x + 40, b.y + 8);
  await page.mouse.down();
  await page.mouse.move(b.x + 40 + dx, b.y + 8 + dy, { steps: 6 });
  await page.mouse.up();
}
export const undo = (page: Page) => page.keyboard.press("ControlOrMeta+z");

export const three = [text("One", 0), text("Two", 320), text("Three", 640)];
export const marked = (page: Page) => page.locator("article[data-selected]");
export const mode = (page: Page) => page.getByRole("button", { name: "Select", exact: true });
export async function beginFrame(page: Page, from: string, to: string) {
  const a = await box(node(page, from)), b = await box(node(page, to));
  await page.mouse.move(a.x - 20, a.y - 20);
  await page.mouse.down();
  await page.mouse.move(b.x + 30, b.y + 30, { steps: 5 });
}

export async function hold(page: Page, name: string, to: { x: number; y: number }) {
  const b = await box(node(page, name).locator(".p-head"));
  await page.mouse.move(b.x + 40, b.y + 8);
  await page.mouse.down();
  await page.mouse.move(b.x + 60, b.y + 30, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
}
export async function mark(page: Page, names: string[]) {
  for (const [i, name] of names.entries()) await node(page, name).locator(".p-head").click(i ? { modifiers: ["ControlOrMeta"] } : {});
}
export async function makeFolder(page: Page, names: string[], title: string) {
  await mark(page, names);
  await page.keyboard.press("ControlOrMeta+g");
  await page.getByLabel("Folder name").fill(title);
  await page.keyboard.press("Enter");
  await expect(folder(page)).toContainText(title);
  await settled(page);
}

/** Hold only the first request by default so an out-of-order second save can overtake it. */
export async function slow(page: Page, rpc: string, { all = false } = {}) {
  let release = () => {}, calls = 0;
  const held = new Promise<void>((r) => { release = r; });
  await page.route(`**/api/rpc/${rpc}`, async (route) => { if (++calls === 1 || all) await held; await route.continue(); });
  return { release, calls: () => calls };
}
