import { expect, type Page, test } from "@playwright/test";
import { settled, start } from "./actions";

const card = (name: string, x: number, y = 0) => ({ name, text: name, w: 300, h: 200, x, y });
const cards = (page: Page) => page.getByRole("group", { name: "On the canvas" }).getByRole("button");
const chat = async (page: Page) => page.goto(`${page.url()}&chat`);
const inView = (page: Page, name: string) => expect(page.locator("article", { hasText: name }).first()).toBeInViewport({ ratio: 0.99 });

test("a card in the chat opens the canvas right at it, also after the dock grows", async ({ page }) => {
  await start(page, [card("Near", 0), card("Far", 6000, 4000)]);
  await chat(page);
  await expect(cards(page)).toHaveText([/Near.*New/, /Far.*New/]);
  await cards(page).nth(1).click();
  await settled(page);
  await inView(page, "Far");
  const width = async () => (await page.locator("article", { hasText: "Far" }).first().boundingBox())?.width;
  await expect.poll(width).toBeGreaterThan(290);
  await expect(page.locator("article", { hasText: "Near" })).not.toBeInViewport();
  await page.locator(".p-dock").evaluate((dock: HTMLElement) => { dock.style.minHeight = "300px"; });
  await settled(page);
  await inView(page, "Far");
  expect(await width()).toBeGreaterThan(290);
  // Coming for a card is not a selection: the next message is not about it.
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(0);
});

test("a card in a folder opens the folder, more than 4 cards end with one tile for all", async ({ page }) => {
  const agent = await start(page, Array.from({ length: 6 }, (_, i) => card(`Card ${i + 1}`, i * 400)));
  await chat(page);
  await expect(cards(page)).toHaveCount(4);
  await expect(cards(page).last()).toContainText("+3");
  await cards(page).last().click();
  await settled(page);
  for (const n of [1, 6]) await inView(page, `Card ${n}`);
  const { artifacts } = await agent.post<{ artifacts: { id: string }[] }>("rpc/canvas");
  await agent.post("rpc/group", { ids: [artifacts[0]?.id] });
  await page.reload();
  await cards(page).first().click();
  await expect(page.locator("article")).toHaveCount(1);
  await settled(page);
  await inView(page, "Card 1");
});
