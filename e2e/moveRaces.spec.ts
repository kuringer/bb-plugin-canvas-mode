import { expect, type Page, test } from "@playwright/test";
import type { Snapshot } from "../shared/model";
import { box, drag, flap, node, saved, settled, start, text, undo } from "./actions";

const path = (page: Page) => page.getByRole("navigation", { name: "Path" });
async function seeded(page: Page) {
  const a = await start(page, [text("Alpha", 0), text("Beta", 340), text("Gamma", 680), { name: "Box", folder: true, x: 200, y: 300 }]);
  const alpha = await saved(a, "Alpha");
  const parent = (await saved(a, "Box")).id;
  await a.tool("canvas_mode_move", { items: [{ id: alpha.id, in: parent, x: 0, y: 0 }] });
  await expect(flap(page)).toHaveText("1 card");
  return { a, alpha, parent };
}

async function hold(page: Page, name: string, x: number, y: number) {
  const b = await box(node(page, name).locator(".p-head"));
  await page.mouse.move(b.x + 40, b.y + 8);
  await page.mouse.down();
  await page.mouse.move(x, y, { steps: 6 });
  await expect(page.locator(".p-drop")).toBeAttached();
}

test("undoing a folder deletion does not announce its child as new", async ({ page }) => {
  await seeded(page);
  await flap(page).click();
  await page.keyboard.press("Backspace");
  await expect(page.getByRole("button", { name: "Trash, 1" })).toBeVisible();
  await undo(page);
  await expect(flap(page)).toHaveText("1 card");
  await expect(page.locator(".p-notice")).toHaveCount(0);
});

test("the drag preview uses the new size even at the same revision", async ({ page }) => {
  const a = await start(page, [{ ...text("Alpha", 0), w: 300, h: 200 }, text("Beta", 950)]);
  const alpha = await saved(a, "Alpha");
  await a.tool("canvas_mode_move", { items: [{ id: alpha.id, w: 900, h: 300 }] });
  await expect(node(page, "Alpha")).toHaveCSS("width", "900px");
  const area = await box(page.locator(".p-canvas"));
  await hold(page, "Alpha", area.x + area.width - 90, area.y + area.height - 60);
  const thumb = page.locator(".p-ghost[data-shown] .p-thumb");
  await expect(thumb).toBeVisible();
  const height = await thumb.evaluate((el: HTMLElement) => Number.parseFloat(el.style.height));
  expect(height).toBeCloseTo(92 * 300 / 900, 2);
  await expect(thumb.locator(":scope > div")).toHaveCSS("width", "900px");
  await page.keyboard.press("Escape");
  await page.mouse.up();
});

test("a closed folder updates the preview when only the size changes", async ({ page }) => {
  const { a, alpha } = await seeded(page);
  const body = page.locator(".p-folder-peek .p-thumb > div");
  await expect(body).toHaveCSS("width", "260px");
  await a.tool("canvas_mode_move", { items: [{ id: alpha.id, w: 900, h: 300 }] });
  expect(await saved(a, "Alpha")).toMatchObject({ w: 900, h: 300, rev: alpha.rev });
  await expect(body).toHaveCSS("width", "900px");
});

test("a title change during a drag updates the accessible name too", async ({ page }) => {
  const a = await start(page, [text("Old", 0), text("Beta", 420)]);
  const before = await saved(a, "Old");
  const card = page.locator(`.react-flow__node[data-id="${before.id}"]`);
  const b = await box(card.locator(".p-head"));
  await hold(page, "Old", b.x + 80, b.y + 45);
  await a.update(0, { name: "New" });
  await expect(card.locator(".p-head")).toContainText("New");
  expect(await card.getAttribute("aria-label")).toBe("New");
  await page.mouse.up();
  await expect.poll(async () => (await saved(a, "New")).x).toBeGreaterThan(before.x);
  await expect(card).toHaveAccessibleName("New");
});

test("undo a move in a trashed folder without leaving another card's full view", async ({ page }) => {
  const { a, alpha, parent } = await seeded(page);
  await flap(page).dblclick();
  await expect(path(page)).toContainText("Box");
  await settled(page);
  await drag(page, "Alpha", 40, 35);
  await expect.poll(async () => (await saved(a, "Alpha")).x).toBeGreaterThan(0);
  await path(page).getByRole("button", { name: "Canvas" }).click();
  await expect(flap(page)).toBeVisible();
  await a.tool("canvas_mode_delete", { ids: [parent] });
  await expect(flap(page)).toHaveCount(0);
  await node(page, "Beta").locator(".p-head").dblclick();
  const full = page.locator(".p-full");
  await expect(full).toBeVisible();
  const refresh = page.waitForResponse("**/api/rpc/canvas");
  await undo(page);
  await (await refresh).finished();
  await expect.poll(async () => (await a.post<{ x: number }[]>("rpc/cards", { cards: [{ id: alpha.id, rev: alpha.rev }] }))[0]?.x).toBe(alpha.x);
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  await expect(full).toBeVisible();
});

async function delayFirst(page: Page, method: string) {
  const url = `**/api/rpc/${method}`;
  let release!: () => void;
  const wait = new Promise<void>((done) => { release = done; });
  await page.route(url, async (route) => { await wait; await route.continue(); }, { times: 1 });
  return { started: page.waitForRequest(url), release };
}

test("the answer to an older move cannot drop a card carried into a folder", async ({ page }) => {
  const { a, parent } = await seeded(page);
  const f = await box(page.locator(".react-flow__node-folder"));
  const over = (name: string) => hold(page, name, f.x + f.width / 2, f.y + f.height / 2);
  const first = await delayFirst(page, "arrange");
  try {
    await over("Beta");
    await expect(page.locator(".p-ghost[data-shown]")).toBeAttached();
    await page.mouse.up();
    await first.started;
    await over("Gamma");
    await expect(path(page)).toContainText("Box");
    await expect(node(page, "Gamma")).toBeVisible();
  } finally { first.release(); }
  await expect(node(page, "Beta")).toBeVisible();
  expect(await node(page, "Gamma").count()).toBe(1);
  await page.mouse.move(700, 475, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await saved(a, "Gamma")).parent).toBe(parent);
});

async function rename(page: Page, title: string) {
  await flap(page).click();
  await page.keyboard.press("F2");
  await page.getByLabel("Folder name").fill(title);
  await page.keyboard.press("Enter");
}

for (const next of ["Second", "Box"]) {
  test(`undo the queued rename to ${next} without skipping the first name`, async ({ page }) => {
    await seeded(page);
    const first = await delayFirst(page, "rename");
    const sent: string[] = [];
    page.on("request", (r) => { if (r.url().endsWith("/rpc/rename")) sent.push(r.postDataJSON().input.title); });
    try {
      await rename(page, "First");
      await first.started;
      await rename(page, next);
    } finally { first.release(); }
    await expect.poll(() => sent).toEqual(["First", next]);
    const title = page.locator(".p-folder-name");
    await expect(title).toHaveText(next);
    await undo(page);
    await expect(title).toHaveText("First");
    await undo(page);
    await expect(title).toHaveText("Box");
  });
}

test("an unchanged folder name leaves the previous undo step on top", async ({ page }) => {
  await seeded(page);
  await rename(page, "First");
  await expect(page.locator(".p-folder-name")).toHaveText("First");
  await rename(page, "First");
  await undo(page);
  await expect(page.locator(".p-folder-name")).toHaveText("Box");
});

test("undo Take apart returns the surviving cards but not a later deletion", async ({ page }) => {
  const { a, parent, alpha } = await seeded(page);
  await a.tool("canvas_mode_move", { items: [{ id: (await saved(a, "Beta")).id, in: parent }] });
  await expect(flap(page)).toHaveText("2 cards");
  await flap(page).click();
  await page.keyboard.press("ControlOrMeta+Shift+g");
  await expect(flap(page)).toHaveCount(0);
  await a.tool("canvas_mode_delete", { ids: [alpha.id] });
  await expect(node(page, "Alpha")).toHaveCount(0);
  await undo(page);
  await expect(flap(page)).toHaveText("1 card");
  expect((await saved(a, "Beta")).parent).toBe(parent);
  await expect(page.getByRole("button", { name: "Trash, 1" })).toBeVisible();
});

test("undo of a folder taken apart returns the cards that are left after one was deleted for good", async ({ page }) => {
  const { a, alpha, parent } = await seeded(page);
  const beta = await saved(a, "Beta");
  await a.tool("canvas_mode_move", { items: [{ id: beta.id, in: parent }] });
  await expect(flap(page)).toHaveText("2 cards");
  await flap(page).click();
  await page.keyboard.press("ControlOrMeta+Shift+g");
  await node(page, "Alpha").locator(".p-head").click();
  await page.keyboard.press("Backspace");
  await page.getByRole("button", { name: "Trash, 1" }).click();
  await page.getByRole("button", { name: "Empty trash" }).click();
  await page.getByRole("button", { name: "Delete 1", exact: true }).click();
  await expect(page.locator(".p-trash")).toContainText("The trash is empty.");
  await page.keyboard.press("Escape");
  await undo(page);
  await expect.poll(async () => (await saved(a, "Beta")).parent).toBe(parent);
  expect((await a.post<Snapshot>("rpc/canvas")).artifacts.map((c) => c.id)).not.toContain(alpha.id);
});
