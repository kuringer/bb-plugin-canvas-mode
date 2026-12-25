import { expect, type Page, test } from "@playwright/test";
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
