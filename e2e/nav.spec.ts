// The strip of cards over the message box (setting "Experimental navigation").
import { expect, type Page, test } from "@playwright/test";
import type { News } from "../shared/model";
import { type Agent, box, card, center, idOf, node, nodes, painted, settled, shot, start, text, view } from "./actions";

const row = (n: number) => Array.from({ length: n }, (_, i) => text(`Card ${i + 1}`, i * 1200));
const strip = (page: Page) => page.getByRole("navigation", { name: "Cards" });
const track = (page: Page) => page.getByRole("slider", { name: "Go to a card" });
const lines = (page: Page) => page.locator(".p-nav-tick");
const count = (page: Page) => page.locator(".p-nav-count");
const picture = (page: Page) => page.locator(".p-nav-preview");
const next = (page: Page) => page.getByRole("button", { name: "Next card" });
const states = async (a: Agent) => Object.values(await a.post<Record<string, News>>("rpc/news")).map((n) => n.state);

/** The card is whole in the free part of the canvas and nothing got marked. */
async function arrived(page: Page, name: string) {
  await expect(async () => {
    const c = await box(node(page, name)), dock = await box(page.locator(".p-dock"));
    expect(Math.abs(c.x + c.width / 2 - 640)).toBeLessThan(8);
    expect(c.y).toBeGreaterThan(50);
    expect(c.y + c.height).toBeLessThan(dock.y);
  }).toPass({ timeout: 4000 });
  await expect(page.locator(".react-flow__node.selected")).toHaveCount(0);
}
async function over(page: Page, line: number) {
  const at = await center(lines(page).nth(line));
  await page.mouse.move(at.x, at.y, { steps: 3 });
  return at;
}

test("without the setting there is no strip, no marks and no question for the server", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (r) => asked.push(r.url()));
  await start(page, row(5));
  await expect(strip(page)).toHaveCount(0);
  await expect(page.locator(".p-new-dot, [data-nav]")).toHaveCount(0);
  expect(asked.some((u) => u.endsWith("/rpc/canvas") || u.endsWith("/rpc/open"))).toBe(true);
  expect(asked.filter((u) => u.endsWith("/rpc/news"))).toEqual([]);
});

test("a line shows its card and a click flies there without marking it", async ({ page }) => {
  const a = await start(page, row(6), "&nav");
  await expect(lines(page)).toHaveCount(6);
  await expect(count(page)).toHaveText("6 cards");
  await expect(picture(page)).toHaveCount(0);
  await over(page, 3);
  await expect(picture(page)).toContainText("Card 4");
  await expect(picture(page)).toContainText("text");
  await expect(card(page, "Card 4")).toHaveAttribute("data-hinted", "");
  await shot(page, "nav-preview");
  await page.mouse.down();
  await page.mouse.up();
  await arrived(page, "Card 4");
  await expect(count(page)).toHaveText("4 / 6");
  // The picture would cover the card it leads to.
  await expect(picture(page)).toHaveCount(0);
  const { context } = await a.say("Hello");
  expect(context).not.toContain(await idOf(page, "Card 4"));
});

test("a very tall card opens at its top, readable, not as a small whole", async ({ page }) => {
  await start(page, [...row(4), { ...text("Tall", 4800), w: 600, h: 3600 }], "&nav");
  await over(page, 4);
  await page.mouse.down();
  await page.mouse.up();
  await expect.poll(async () => (await view(page)).zoom).toBeCloseTo(0.5, 2);
  await settled(page);
  const c = await box(node(page, "Tall")), area = await box(page.locator(".p-canvas"));
  expect(c.y - area.y).toBeCloseTo(64, 0);
  expect(c.x + c.width / 2).toBeCloseTo(area.x + area.width / 2, 0);
  await expect(count(page)).toHaveText("5 / 5");
  await page.getByRole("button", { name: "Previous card" }).click();
  await arrived(page, "Card 4");
});

test("dragging along the strip shows the cards, letting go flies to the last one", async ({ page }) => {
  await start(page, row(6), "&nav");
  const from = await over(page, 0);
  const before = await view(page);
  await page.mouse.down();
  const to = await center(lines(page).nth(4));
  await page.mouse.move(to.x, from.y + 200, { steps: 8 });
  await expect(picture(page)).toContainText("Card 5");
  expect(await view(page)).toEqual(before);
  await page.mouse.up();
  await arrived(page, "Card 5");
});

test("the arrows go by one, and by hand on from the card in view", async ({ page }) => {
  await start(page, row(5), "&nav");
  await next(page).click();
  await arrived(page, "Card 1");
  await next(page).click();
  await arrived(page, "Card 2");
  await expect(count(page)).toHaveText("2 / 5");
  // The keys belong to the canvas again.
  await expect(page.locator(".p-canvas")).toBeFocused();
  // The user moves on by themselves: 1200 px to the next card.
  await page.mouse.move(640, 300);
  await page.mouse.wheel(1200, 0);
  await expect(count(page)).toHaveText("5 cards");
  await settled(page);
  await next(page).click();
  await arrived(page, "Card 4");
  await page.getByRole("button", { name: "Show whole canvas" }).click();
  await expect(count(page)).toHaveText("5 cards");
});

test("the keyboard goes along the strip and does not move the marked card", async ({ page }) => {
  await start(page, row(5), "&nav");
  await node(page, "Card 2").click();
  await expect(count(page)).toHaveText("2 / 5");
  const place = await node(page, "Card 2").evaluate((e) => (e as HTMLElement).style.transform);
  await track(page).focus();
  await page.keyboard.press("ArrowRight");
  await expect(track(page)).toHaveAttribute("aria-valuetext", "Card 3 of 5: Card 3, text");
  await expect(picture(page)).toContainText("Card 3");
  await page.keyboard.press("End");
  await expect(picture(page)).toContainText("Card 5");
  await page.keyboard.press("Escape");
  await expect(picture(page)).toHaveCount(0);
  await expect(node(page, "Card 2")).toHaveClass(/selected/);
  await page.keyboard.press("Home");
  await page.keyboard.press("Enter");
  await expect(count(page)).toHaveText("1 / 5");
  await expect(track(page)).toBeFocused();
  expect(await node(page, "Card 2").evaluate((e) => (e as HTMLElement).style.transform)).toBe(place);
});

for (const hand of ["press", "wheel"] as const) test(`the user takes the canvas during a flight (${hand})`, async ({ page }) => {
  await start(page, row(8), "&nav");
  // A busy computer needs longer than the flight to move a hand, so the flight takes 10 times longer until then.
  const slow = (on: boolean) => page.evaluate((on) => {
    // biome-ignore lint/complexity/useDateNow: that is the one changed here
    const real = () => new Date().getTime(), at = real();
    Date.now = () => (on ? at + (real() - at) / 10 : real());
    performance.now = () => Date.now() - performance.timeOrigin;
  }, on);
  await over(page, 0);
  await page.mouse.down();
  await page.mouse.up();
  await arrived(page, "Card 1");
  await over(page, 7);
  const before = await view(page);
  await slow(true);
  await page.mouse.down();
  await page.mouse.up();
  await page.mouse.move(640, 90);
  // Early in the flight.
  await expect.poll(async () => (await view(page)).x, { intervals: [10] }).not.toBeCloseTo(before.x, 0);
  if (hand === "press") await page.mouse.down();
  else await page.mouse.wheel(0, 2);
  await painted(page);
  await painted(page);
  const taken = await view(page);
  await slow(false);
  await page.waitForTimeout(700);
  const after = await view(page);
  expect(after.x).toBeCloseTo(taken.x, 0);
  // It did not get there.
  expect(Math.abs((await center(node(page, "Card 8"))).x - 640)).toBeGreaterThan(50);
  if (hand === "press") await page.mouse.up();
});

test("cards of the agent are new until the user goes to them, also after a reload", async ({ page }) => {
  const a = await start(page, row(4), "&nav");
  await expect(page.locator(".p-new-dot")).toHaveCount(0);
  await a.tool("canvas_mode_create", text("Fresh one", 4800));
  await a.tool("canvas_mode_create", text("Fresh two", 6000));
  await a.update(0, { text: "Better" });
  await expect(count(page)).toHaveText("3 new");
  await expect(page.getByRole("img", { name: "New", exact: true })).toHaveCount(2);
  await expect(card(page, "Better").getByRole("img", { name: "Changed" })).toBeVisible();
  await shot(page, "nav-new");
  await page.reload();
  await settled(page);
  await expect(count(page)).toHaveText("3 new");
  await count(page).click();
  await arrived(page, "Better");
  await expect(count(page)).toHaveText("2 new");
  await count(page).click();
  await arrived(page, "Fresh one");
  await count(page).click();
  await arrived(page, "Fresh two");
  await expect(count(page)).toHaveText("6 / 6");
  await expect(page.locator(".p-new-dot")).toHaveCount(0);
  expect(await states(a)).toEqual(Array(6).fill("seen"));
});

test("a card the user reads for a while is seen, a small one from far away is not", async ({ page }) => {
  const a = await start(page, row(5), "&nav");
  await a.tool("canvas_mode_create", text("Fresh", 6000));
  await expect(count(page)).toHaveText("1 new");
  const wait = async () => {
    for (let i = 0; i < 14; i++) {
      await page.mouse.move(600 + i, 90);
      await page.waitForTimeout(200);
    }
  };
  await settled(page);
  expect((await view(page)).zoom).toBeLessThan(0.5);
  await wait();
  await expect(count(page)).toHaveText("1 new");
  // The last card in the middle, by hand.
  await page.getByRole("button", { name: "Previous card" }).focus();
  const at = await center(node(page, "Fresh"));
  await page.mouse.move(at.x, at.y);
  await page.keyboard.down("Control");
  for (let i = 0; i < 12; i++) await page.mouse.wheel(0, -40);
  await page.keyboard.up("Control");
  await settled(page);
  expect((await view(page)).zoom).toBeGreaterThan(0.5);
  await wait();
  await expect(count(page)).not.toHaveText("1 new");
});

test("a new card in a closed folder: the folder has the dot and the button opens it", async ({ page }) => {
  const a = await start(page, row(5), "&nav");
  await a.post("rpc/group", { ids: [await idOf(page, "Card 1"), await idOf(page, "Card 2")] });
  await expect(lines(page)).toHaveCount(4);
  const folder = await page.locator(".react-flow__node-folder").getAttribute("data-id");
  await a.tool("canvas_mode_create", { name: "Inside", text: "# Inside", in: folder });
  await expect(count(page)).toHaveText("1 new");
  await expect(page.locator(".p-folder .p-new-dot")).toHaveCount(1);
  await expect(page.locator(".p-nav-tick[data-new]")).toHaveCount(1);
  await count(page).click();
  await arrived(page, "Inside");
  await expect(lines(page)).toHaveCount(3);
  await expect(count(page)).toHaveText("3 / 3");
  await page.getByRole("button", { name: "Canvas", exact: true }).click();
  await expect(lines(page)).toHaveCount(4);
  await expect(count(page)).toHaveText("4 cards");
  await expect(page.locator(".p-new-dot")).toHaveCount(0);
});

test("fewer than 4 cards need no strip, hundreds of them fit in", async ({ page }) => {
  const a = await start(page, row(3), "&nav");
  await expect(strip(page)).toHaveCount(0);
  await a.tool("canvas_mode_create", text("Card 4", 3600));
  await expect(lines(page)).toHaveCount(4);
  for (let k = 0; k < 116; k += 29) await Promise.all(Array.from({ length: 29 }, (_, j) => k + j).map((i) => a.tool("canvas_mode_create", { name: `Card ${i + 5}`, note: `Note ${i + 5}`, x: (i % 20) * 400, y: 400 + Math.floor(i / 20) * 300 })));
  await expect(lines(page)).toHaveCount(120);
  const nav = await box(strip(page)), dock = await box(page.locator(".p-dock")), t = await box(track(page));
  expect(nav.x).toBeGreaterThanOrEqual(dock.x);
  expect(nav.x + nav.width).toBeLessThanOrEqual(dock.x + dock.width + 1);
  for (const i of [0, 60, 119]) {
    const l = await box(lines(page).nth(i));
    expect(l.x).toBeGreaterThanOrEqual(t.x - 1);
    expect(l.x + l.width).toBeLessThanOrEqual(t.x + t.width + 1);
  }
  await shot(page, "nav-120");
  await over(page, 60);
  await page.mouse.down();
  await page.mouse.up();
  await expect(count(page)).toHaveText("116 new");
  await expect(lines(page).nth(60)).toHaveAttribute("data-current", "");
});

test("moving the canvas does not draw the strip or the cards again", async ({ page }) => {
  await start(page, row(12), "&nav");
  const changes = await page.evaluate(async () => {
    const seen: string[] = [];
    const watch = new MutationObserver((list) => { for (const m of list) if (m.type === "childList") seen.push((m.target as Element).className); });
    watch.observe(document.querySelector(".p-dock") as Element, { childList: true, subtree: true });
    const pane = document.querySelector(".react-flow__pane") as Element;
    for (let i = 0; i < 20; i++) {
      pane.dispatchEvent(new WheelEvent("wheel", { deltaX: 30, bubbles: true, cancelable: true, clientX: 600, clientY: 200 }));
      await new Promise(requestAnimationFrame);
    }
    watch.disconnect();
    return seen;
  });
  expect(changes).toEqual([]);
  const inView = await page.locator(".p-nav-tick[data-in]").count();
  expect(inView).toBeLessThan(12);
});

test.describe("touch", () => {
  test.use({ hasTouch: true, viewport: { width: 800, height: 700 } });
  test("a tap next to a line goes to the nearest card", async ({ page }) => {
    await start(page, row(5), "&nav");
    const at = await center(lines(page).nth(2));
    await page.touchscreen.tap(at.x + 4, at.y + 12);
    await expect(count(page)).toHaveText("3 / 5");
    await expect(picture(page)).toHaveCount(0);
  });
});

test.describe("less motion", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });
  test("a jump is there at once", async ({ page }) => {
    await start(page, row(5), "&nav");
    await over(page, 4);
    await page.mouse.down();
    await page.mouse.up();
    await painted(page);
    await painted(page);
    expect(Math.abs((await center(node(page, "Card 5"))).x - 640)).toBeLessThan(8);
    await expect(nodes(page)).toHaveCount(5);
  });
});
