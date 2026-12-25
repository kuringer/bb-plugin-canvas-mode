// Coming back to a canvas: the place the user left, or the whole canvas.
import { expect, type Page, test } from "@playwright/test";
import type { Snapshot } from "../shared/model";
import { card, folder, idOf, nodes, settled, start, view } from "./actions";

const text = (name: string, x: number, y = 0) => ({ name, text: name, w: 300, h: 200, x, y });
/** Far enough that the whole canvas shows both cards small. */
const far = [text("Near", 0), text("Far", 3000)];

async function pan(page: Page, x: number, y: number) {
  await page.mouse.move(640, 300);
  await page.mouse.wheel(x, y);
  await settled(page);
}
async function back(page: Page, how: "reload" | "chat") {
  if (how === "reload") await page.reload();
  else {
    await page.evaluate(() => window.dispatchEvent(new Event("away")));
    await expect(page.getByText("Away")).toBeVisible();
    await page.evaluate(() => window.dispatchEvent(new Event("away")));
  }
  await settled(page);
}
async function same(page: Page, before: { x: number; y: number; zoom: number }) {
  const now = await view(page);
  for (const k of ["x", "y", "zoom"] as const) expect(now[k]).toBeCloseTo(before[k], 1);
}

for (const how of ["reload", "chat"] as const) {
  test(`the canvas opens where the user left it (${how})`, async ({ page }) => {
    await start(page, far);
    const whole = await view(page);
    await pan(page, 150, 40);
    const before = await view(page);
    expect(before.x).not.toBeCloseTo(whole.x, 0);
    await back(page, how);
    await same(page, before);
    // Also the second time, when nobody touched the view in between.
    await back(page, how);
    await same(page, before);
  });
}

test("a whole canvas nobody touched opens whole, also with a new card", async ({ page }) => {
  const agent = await start(page, far);
  await page.evaluate(() => window.dispatchEvent(new Event("away")));
  await agent.tool("canvas_mode_create", text("Later", 5000));
  await page.evaluate(() => window.dispatchEvent(new Event("away")));
  await settled(page);
  for (const name of ["Near", "Far", "Later"]) await expect(card(page, name)).toBeInViewport({ ratio: 0.99 });
});

test("with the setting for the whole canvas the place is not used", async ({ page }) => {
  await start(page, far);
  const whole = await view(page);
  await pan(page, 150, 40);
  await page.goto(`${page.url()}&whole`);
  await settled(page);
  await same(page, whole);
});

test("an open folder and the canvas under it stay as they were", async ({ page }) => {
  const agent = await start(page, [text("In", 0), text("Out", 900)]);
  await agent.post("rpc/group", { ids: [await idOf(page, "In")] });
  await expect(folder(page)).toHaveCount(1);
  await pan(page, 60, 30);
  const canvas = await view(page);
  await folder(page).dblclick();
  await expect(nodes(page)).toHaveCount(1);
  await settled(page);
  const inside = await view(page);
  await back(page, "chat");
  await expect(nodes(page)).toHaveCount(1);
  await expect(card(page, "In")).toBeVisible();
  await same(page, inside);
  await page.keyboard.press("Escape");
  await expect(card(page, "Out")).toBeVisible();
  await settled(page);
  await same(page, canvas);
});

test("a card in the full view stays there", async ({ page }) => {
  await start(page, far);
  await card(page, "Near").dblclick();
  await expect(page.locator(".p-full")).toBeVisible();
  await page.reload();
  await expect(page.locator(".p-full")).toContainText("Near");
  await page.keyboard.press("Escape");
  await expect(page.locator(".p-full")).toHaveCount(0);
});

test("a card made in the meantime out of sight is announced, one in sight is not", async ({ page }) => {
  const agent = await start(page, [text("Here", 0)]);
  await pan(page, 40, 20);
  const before = await view(page);
  await page.evaluate(() => window.dispatchEvent(new Event("away")));
  await agent.tool("canvas_mode_create", text("Hidden", 6000));
  await page.evaluate(() => window.dispatchEvent(new Event("away")));
  await settled(page);
  await same(page, before);
  await page.getByRole("button", { name: "Show", exact: true }).click();
  await expect(card(page, "Hidden")).toBeInViewport({ ratio: 0.99 });
  await settled(page);
  await back(page, "chat");
  await expect(page.getByRole("button", { name: "Show", exact: true })).toHaveCount(0);
});

test("a place without cards opens the whole canvas", async ({ page }) => {
  const agent = await start(page, far);
  await pan(page, 40, 0);
  const { artifacts } = await agent.post<Snapshot>("rpc/canvas");
  await page.evaluate(() => window.dispatchEvent(new Event("away")));
  await agent.tool("canvas_mode_move", { items: artifacts.map((a, i) => ({ id: a.id, x: 50_000 + i * 400 })) });
  await page.evaluate(() => window.dispatchEvent(new Event("away")));
  await settled(page);
  for (const name of ["Near", "Far"]) await expect(card(page, name)).toBeInViewport({ ratio: 0.99 });
});

test("a click on a card in the chat wins over the place", async ({ page }) => {
  await start(page, far);
  await pan(page, 150, 40);
  await page.goto(`${page.url()}&chat`);
  await page.getByRole("group", { name: "On the canvas" }).getByRole("button").nth(1).click();
  await settled(page);
  await expect(card(page, "Far")).toBeInViewport({ ratio: 0.99 });
  expect((await view(page)).zoom).toBeGreaterThan(0.9);
});

const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("canvas-mode.places") ?? "[]").find(([t]: [string]) => t === new URLSearchParams(location.search).get("t"))?.[1]);
async function away(page: Page) {
  await page.evaluate(() => window.dispatchEvent(new Event("away")));
  await expect(page.getByText("Away")).toBeVisible();
}

test("a second window nobody touched does not overwrite a newer place", async ({ page }) => {
  await start(page, far);
  await pan(page, 80, 0);
  const first = await view(page);
  await away(page);
  const second = await page.context().newPage();
  await second.goto(page.url());
  await settled(second);
  await same(second, first);
  await page.evaluate(() => window.dispatchEvent(new Event("away")));
  await settled(page);
  await pan(page, 100, 0);
  const newer = await view(page);
  expect(newer.x).not.toBeCloseTo(first.x, 0);
  await away(page);
  await away(second);
  expect((await saved(second)).view.x).toBeCloseTo(newer.x, 1);
  // Touched, it is the latest one.
  await second.evaluate(() => window.dispatchEvent(new Event("away")));
  await settled(second);
  await pan(second, 60, 0);
  const latest = await view(second);
  await away(second);
  expect((await saved(second)).view.x).toBeCloseTo(latest.x, 1);
});

test("an open empty folder stays open", async ({ page }) => {
  const agent = await start(page, [text("Out", 0)]);
  await agent.post("rpc/group", { ids: [] });
  await folder(page).dblclick();
  await expect(page.getByText("The folder is empty")).toBeVisible();
  await page.reload();
  await expect(page.getByText("The folder is empty")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(card(page, "Out")).toBeInViewport({ ratio: 0.99 });
});

test("an open folder whose cards moved out of sight shows them", async ({ page }) => {
  const agent = await start(page, [text("In", 0), text("Out", 900)]);
  const id = await idOf(page, "In");
  await agent.post("rpc/group", { ids: [id] });
  await folder(page).dblclick();
  await expect(nodes(page)).toHaveCount(1);
  await settled(page);
  await away(page);
  await agent.tool("canvas_mode_move", { items: [{ id, x: 50_000 }] });
  await page.evaluate(() => window.dispatchEvent(new Event("away")));
  await settled(page);
  await expect(card(page, "In")).toBeInViewport({ ratio: 0.99 });
  await expect(card(page, "Out")).toHaveCount(0);
});

test("a card in the full view stays there when the agent moves it far away", async ({ page }) => {
  const agent = await start(page, far);
  const id = await idOf(page, "Near");
  await card(page, "Near").dblclick();
  await expect(page.locator(".p-full")).toBeVisible();
  await away(page);
  const { artifacts } = await agent.post<Snapshot>("rpc/canvas");
  await agent.tool("canvas_mode_move", { items: artifacts.map((a) => ({ id: a.id, x: a.id === id ? 50_000 : 54_000 })) });
  await page.evaluate(() => window.dispatchEvent(new Event("away")));
  await expect(page.locator(".p-full")).toContainText("Near");
  await page.keyboard.press("Escape");
  await expect(card(page, "Near")).toBeInViewport({ ratio: 0.99 });
});

test("a folder deleted while it was open does not overwrite a newer place", async ({ page }) => {
  const agent = await start(page, [text("In", 0), text("Out", 900)]);
  await agent.post("rpc/group", { ids: [await idOf(page, "In")] });
  await expect(folder(page)).toHaveCount(1);
  const id = await folder(page).getAttribute("data-id");
  await pan(page, 80, 0);
  await folder(page).dblclick();
  await expect(nodes(page)).toHaveCount(1);
  await settled(page);
  await back(page, "chat");
  const newer = await page.context().newPage();
  await newer.goto(page.url());
  await settled(newer);
  await newer.keyboard.press("Escape");
  await expect(card(newer, "Out")).toBeVisible();
  await pan(newer, 160, 0);
  const latest = await view(newer);
  await away(newer);
  await agent.post("rpc/ungroup", { id });
  await expect(card(page, "Out")).toBeVisible();
  await settled(page);
  await away(page);
  expect((await saved(page)).view.x).toBeCloseTo(latest.x, 1);
});
