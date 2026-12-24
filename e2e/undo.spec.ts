// The user and the agent change the canvas at the same time, or the connection is slow.
import { expect, type Page, test } from "@playwright/test";
import { overlaps } from "../shared/model";
import { box, drag, flap, node, placeOf, saved, settled, start, text, undo } from "./actions";

async function withBox(page: Page, cards: Record<string, unknown>[]) {
  const a = await start(page, cards);
  await a.tool("canvas_mode_create", { name: "Box", folder: true, x: 0, y: 300 });
  await expect(flap(page)).toBeVisible();
  await settled(page);
  return a;
}

test("a step the server refuses does not block the older ones", async ({ page }) => {
  const a = await withBox(page, [text("Alpha", 0), text("Beta", 300)]);
  await drag(page, "Alpha", 0, -40);
  await expect.poll(async () => (await saved(a, "Alpha")).y).toBeLessThan(0);
  await node(page, "Beta").locator(".p-head").click({ button: "right" });
  await page.getByRole("menuitem", { name: /^Move to/ }).click();
  await page.getByRole("menuitem", { name: "Box" }).click();
  await expect(flap(page)).toHaveText("1 card");
  await a.tool("canvas_mode_delete", { ids: [(await saved(a, "Beta")).id] });
  await expect(flap(page)).toHaveText("empty");
  await undo(page);
  await expect(page.locator(".p-error")).toContainText("is deleted");
  await undo(page);
  await expect.poll(async () => (await saved(a, "Alpha")).y).toBe(0);
});

test("steps on cards of a folder that was deleted for good are forgotten", async ({ page }) => {
  const a = await withBox(page, [text("Alpha", 0), text("Beta", 300)]);
  await a.tool("canvas_mode_move", { items: [{ id: (await saved(a, "Beta")).id, in: (await saved(a, "Box")).id }] });
  await expect(flap(page)).toHaveText("1 card");
  await drag(page, "Alpha", 0, -40);
  await flap(page).dblclick();
  const path = page.getByRole("navigation", { name: "Path" }).getByRole("button");
  await expect(path).toBeVisible();
  await settled(page);
  await drag(page, "Beta", 30, 40);
  await path.click();
  await flap(page).click();
  await page.keyboard.press("Backspace");
  await page.getByRole("button", { name: /^Trash, 1/ }).click();
  await page.getByRole("button", { name: "Empty trash" }).click();
  await page.getByRole("button", { name: /^Delete \d/ }).click();
  await expect(page.locator(".p-trash")).toContainText("The trash is empty.");
  await page.keyboard.press("Escape");
  await page.locator(".react-flow__pane").click({ position: { x: 900, y: 90 } });
  await undo(page);
  await expect.poll(async () => (await saved(a, "Alpha")).y).toBe(0);
  await expect(page.locator(".p-error")).toHaveCount(0);
});

test("two quick undos on a slow connection run newest first", async ({ page }) => {
  const a = await start(page, [text("Alpha", 0)]);
  await page.route("**/api/rpc/layout", async (r) => { await new Promise((n) => setTimeout(n, 250)); await r.continue(); });
  const first = page.waitForResponse("**/api/rpc/layout");
  await drag(page, "Alpha", 0, 60);
  await first;
  expect((await saved(a, "Alpha")).y).toBeGreaterThan(0);
  let answers = 0;
  page.on("response", (r) => { if (r.url().endsWith("rpc/layout")) answers++; });
  await drag(page, "Alpha", 0, 60);
  await undo(page);
  await undo(page);
  await expect.poll(() => answers).toBe(3);
  expect((await saved(a, "Alpha")).y).toBe(0);
});

test("undos that wait take back what the user meant, not what they do meanwhile", async ({ page }) => {
  const a = await start(page, [text("Alpha", 0), text("Beta", 300)]);
  await page.route("**/api/rpc/layout", async (r) => { await new Promise((n) => setTimeout(n, 500)); await r.continue(); });
  let answers = 0;
  page.on("response", (r) => { if (r.url().endsWith("rpc/layout")) answers++; });
  await drag(page, "Alpha", 0, 60);
  await drag(page, "Alpha", 0, 60);
  await undo(page);
  await undo(page);
  await drag(page, "Beta", 0, 60);
  await expect.poll(() => answers).toBe(5);
  expect((await saved(a, "Alpha")).y).toBe(0);
  expect((await saved(a, "Beta")).y).toBeGreaterThan(0);
});

test("a broken connection keeps the order of the steps", async ({ page }) => {
  const a = await start(page, [text("Alpha", 0)]);
  await drag(page, "Alpha", 0, 60);
  await expect.poll(async () => (await saved(a, "Alpha")).y).toBeGreaterThan(0);
  const first = (await saved(a, "Alpha")).y;
  await drag(page, "Alpha", 0, 60);
  await expect.poll(async () => (await saved(a, "Alpha")).y).toBeGreaterThan(first);
  // Both undos must be in flight before the connection breaks. Otherwise the second
  // keystroke is a legitimate retry and dismisses the notice before we can read it.
  let disconnect!: () => void;
  const pending = new Promise<void>((resolve) => { disconnect = resolve; });
  await page.route("**/api/rpc/layout", async (r) => { await pending; await r.abort(); }, { times: 1 });
  await undo(page);
  await undo(page);
  disconnect();
  await expect(page.getByRole("button", { name: "Try again" }).last()).toBeVisible();
  await undo(page);
  await expect.poll(async () => (await saved(a, "Alpha")).y).toBe(first);
  await undo(page);
  await expect.poll(async () => (await saved(a, "Alpha")).y).toBe(0);
});

test("tidy up counts with the size after a resize", async ({ page }) => {
  const a = await start(page, [text("Alpha", 0), text("Beta", 300)]);
  await a.tool("canvas_mode_move", { items: [{ id: (await saved(a, "Alpha")).id, w: 700, h: 500 }, { id: (await saved(a, "Beta")).id, x: 900 }] });
  await expect.poll(async () => (await placeOf(page, "Beta"))[0]).toBe(900);
  await settled(page);
  const done = page.waitForResponse("**/api/rpc/layout");
  await page.locator(".react-flow__pane").click({ button: "right", position: { x: 1200, y: 90 } });
  await page.getByRole("menuitem", { name: "Tidy up" }).click();
  await done;
  expect(overlaps(await saved(a, "Alpha"), await saved(a, "Beta"))).toBe(false);
});

test("a card carried through a folder and back leaves no picture behind", async ({ page }) => {
  const a = await withBox(page, [text("Alpha", 0), text("Beta", 300)]);
  const b = await box(node(page, "Beta").locator(".p-head"));
  const f = await box(page.locator(".react-flow__node-folder"));
  await page.mouse.move(b.x + 40, b.y + 8);
  await page.mouse.down();
  await page.mouse.move(b.x + 60, b.y + 30, { steps: 3 });
  await page.mouse.move(f.x + f.width / 2, f.y + f.height / 2, { steps: 6 });
  const path = page.getByRole("navigation", { name: "Path" }).getByRole("button");
  await expect(path).toBeVisible();
  const c = await box(path);
  await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2, { steps: 5 });
  await expect(path).toHaveCount(0);
  const done = page.waitForResponse("**/api/rpc/layout");
  await page.mouse.move(800, 300, { steps: 5 });
  await page.mouse.up();
  await done;
  await a.tool("canvas_mode_move", { items: [{ id: (await saved(a, "Beta")).id, in: (await saved(a, "Box")).id }] });
  await expect(flap(page)).toHaveText("1 card");
  await expect(page.locator(".react-flow__node .p-head", { hasText: "Beta" })).toHaveCount(0);
});

test("a page the agent just changed does not take the keyboard from the message", async ({ page }) => {
  const a = await start(page, [{ name: "Form", html: "<input id='i'>", x: 0, y: 0 }]);
  await page.locator(".react-flow__node .p-head").dblclick();
  const full = page.locator(".p-full");
  await expect(full).toBeVisible();
  const message = page.getByLabel("Message", { exact: true });
  await message.click();
  await page.mouse.move(640, 300);
  await page.keyboard.type("abc");
  await a.update(0, { html: "<p>new</p><input id='i'><script>i.focus()</script>" });
  const inside = full.frameLocator("iframe").frameLocator("iframe");
  await expect(inside.locator("p")).toHaveText("new");
  await page.waitForTimeout(300);
  await page.keyboard.type("def");
  await expect(message).toHaveValue("abcdef");
  // One move of the pointer and the page is live again.
  await page.mouse.move(600, 320, { steps: 3 });
  await expect(full.locator(".p-shield")).toHaveCount(0);
  await inside.locator("#i").click();
  await page.keyboard.type("in the page");
  await expect(inside.locator("#i")).toHaveValue("in the page");
});

test("undo of a new note waits for the saves before it", async ({ page }) => {
  const a = await start(page, [text("Alpha", 0)]);
  let arrive = () => {};
  const slow = new Promise<void>((done) => { arrive = done; });
  const calls: string[] = [];
  await page.route(/rpc\/(layout|remove)$/, async (r) => {
    calls.push(r.request().url().split("/").at(-1) ?? "");
    if (calls.length === 1) await slow;
    await r.continue();
  });
  await drag(page, "Alpha", 0, 60);
  await expect.poll(() => calls).toEqual(["layout"]);
  await page.getByRole("button", { name: "Note", exact: true }).click();
  await page.getByLabel("Note text").press("Escape");
  await undo(page);
  // There is nothing to wait for: the request must not go out.
  await page.waitForTimeout(300);
  expect(calls).toEqual(["layout"]);
  arrive();
  await expect.poll(() => calls).toEqual(["layout", "remove"]);
  await expect(page.locator(".p-note")).toHaveCount(0);
  expect((await saved(a, "Alpha")).y).toBeGreaterThan(0);
});
