// Marking cards next to everything else that wants a click, a key or a finger.
import { expect, type Page, test } from "@playwright/test";
import { box, card, node, placeOf, settled, shot, start, text } from "./actions";

const three = [text("One", 0), text("Two", 320), text("Three", 640)];
const long = { ...text("Long", 0), text: `# Long\n\n${"line\n\n".repeat(80)}` };
const marked = (page: Page) => page.locator("article[data-selected]");
const mode = (page: Page) => page.getByRole("button", { name: "Select S" });
const view = (page: Page) => page.locator(".react-flow__viewport").evaluate((e: HTMLElement) => (e.style.transform.match(/-?[\d.]+/g) ?? []).map(Number));
const painted = (page: Page) => page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
const click = (page: Page, name: string) => card(page, name).locator(".p-body").click();
/** A button of bb outside the plugin that counts its clicks. */
const outside = (page: Page) => page.evaluate(() => {
  const b = document.createElement("button");
  b.textContent = "bb 0";
  b.style.cssText = "position:fixed;left:0;top:0;z-index:999;width:80px;height:30px";
  let n = 0;
  b.onclick = () => { b.textContent = `bb ${++n}`; };
  document.body.append(b);
});

test("the arrow keys move what a click has marked", async ({ page }) => {
  await start(page, three);
  await mode(page).click();
  const one = await placeOf(page, "One"), third = await placeOf(page, "Three");
  await click(page, "One");
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => placeOf(page, "One")).not.toEqual(one);
  // The card that is taken out had the focus: the next one gets it.
  await click(page, "Three");
  await click(page, "One");
  await expect(marked(page)).toHaveCount(1);
  const stays = await placeOf(page, "One");
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => placeOf(page, "Three")).not.toEqual(third);
  expect(await placeOf(page, "One")).toEqual(stays);
});

test("a frame that moved the canvas leaves it there when its first card is off the screen", async ({ page }) => {
  await start(page, [...three, text("Far", 2600)]);
  await page.getByRole("button", { name: "Zoom to 100%" }).click();
  await settled(page);
  await page.locator(".react-flow__pane").evaluate((e) => e.dispatchEvent(new WheelEvent("wheel", { deltaX: -1150, bubbles: true, cancelable: true })));
  await page.locator(".react-flow__pane").click({ position: { x: 5, y: 300 } });
  await page.keyboard.press("s");
  const c = await box(page.locator(".p-canvas")), one = await box(node(page, "One"));
  await page.mouse.move(one.x - 15, one.y - 15);
  await page.mouse.down();
  await page.mouse.move(c.x + c.width - 3, one.y + 60, { steps: 5 });
  await expect.poll(async () => { const b = await box(node(page, "One")); return b.x + b.width; }, { timeout: 10_000 }).toBeLessThan(c.x);
  await page.mouse.move(c.x + 500, one.y + 60);
  await page.mouse.up();
  const after = await view(page);
  await expect(marked(page)).not.toHaveCount(0);
  await settled(page);
  expect(await view(page)).toEqual(after);
});

test("S in the middle of a frame does not lose the marks", async ({ page }) => {
  await start(page, three);
  await card(page, "Three").locator(".p-head").click();
  await page.keyboard.press("s");
  const a = await box(node(page, "One")), b = await box(node(page, "Two"));
  await page.mouse.move(a.x - 20, a.y - 20);
  await page.mouse.down();
  await page.mouse.move(b.x + 30, b.y + 30, { steps: 5 });
  await expect(marked(page)).toHaveCount(3);
  await page.keyboard.press("s");
  await expect(page.locator(".p-select-box")).toBeVisible();
  await page.mouse.up();
  await expect(page.locator(".p-select-box")).toBeHidden();
  await expect(mode(page)).toHaveAttribute("aria-pressed", "false");
  await expect(marked(page)).toHaveCount(3);
});

test("S stays a letter in menus and fields", async ({ page }) => {
  await start(page, three);
  await card(page, "One").locator(".p-head").click();
  await page.getByRole("option", { name: "Sonnet" }).focus();
  await page.keyboard.press("s");
  await painted(page);
  await expect(mode(page)).toHaveAttribute("aria-pressed", "false");
  for (const html of ['<div id="t" contenteditable="plaintext-only">x</div>', '<div id="t" contenteditable="">x</div>', '<div id="t" role="textbox" tabindex="0">x</div>', '<select id="t"><option>a<option>s</select>']) {
    await page.locator(".p-dock").evaluate((dock, h) => { dock.querySelector("#t")?.remove(); dock.insertAdjacentHTML("afterbegin", h); }, html);
    await page.locator("#t").focus();
    await page.keyboard.press("s");
    await painted(page);
    await expect(mode(page), html).toHaveAttribute("aria-pressed", "false");
  }
});

test("a link in a card is marked, not opened", async ({ page }) => {
  await start(page, three);
  await card(page, "One").locator(".p-text").evaluate((e) => e.insertAdjacentHTML("afterbegin", '<a href="#gone" style="display:block">link</a>'));
  const url = page.url();
  await mode(page).click();
  await page.getByRole("link", { name: "link" }).click();
  await expect(marked(page)).toHaveCount(1);
  expect(page.url()).toBe(url);
});

test("a wheel in a frame moves the canvas, also over a marked long card", async ({ page }) => {
  await start(page, [long, text("Two", 320)]);
  await mode(page).click();
  await click(page, "Long");
  const b = await box(node(page, "Long")), before = await view(page);
  await page.mouse.move(b.x - 20, b.y - 20);
  await page.mouse.down();
  await page.mouse.move(b.x + 60, b.y + 80, { steps: 4 });
  await painted(page);
  await page.mouse.wheel(0, 60);
  await expect.poll(() => view(page)).not.toEqual(before);
  expect(await card(page, "Long").locator(".p-scroll").evaluate((e) => e.scrollTop)).toBe(0);
  await page.mouse.up();
});

test("a key on a button of bb works after a frame ended by a window switch", async ({ page }) => {
  await start(page, three);
  await outside(page);
  await mode(page).click();
  const a = await box(node(page, "One"));
  await page.mouse.move(a.x - 20, a.y - 20);
  await page.mouse.down();
  await page.mouse.move(a.x + 40, a.y + 40, { steps: 4 });
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(page.locator(".p-select-box")).toBeHidden();
  await page.getByText("bb 0").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("bb 1")).toBeVisible();
  await page.mouse.up();
});

test("a click into the text of an open note keeps the group", async ({ page }) => {
  await start(page, three);
  await mode(page).click();
  await click(page, "One");
  await click(page, "Three");
  await page.getByRole("button", { name: "Note", exact: true }).click();
  const field = page.getByLabel("Note text");
  await field.fill("hello");
  await settled(page);
  const before = await marked(page).count();
  expect(before).toBeGreaterThanOrEqual(2);
  await field.dispatchEvent("click", { detail: 1 });
  await painted(page);
  await expect(marked(page)).toHaveCount(before);
  await expect(field).toBeVisible();
});

test.describe("touch", () => {
  test.use({ hasTouch: true });
  test("a frame starts on a text card too, and the next tap elsewhere is not lost", async ({ page }) => {
    await start(page, [long, text("Two", 320), text("Three", 640)]);
    await outside(page);
    await mode(page).tap();
    const cdp = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...touchPoints: { x: number; y: number }[]) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
    const body = await box(card(page, "Long").locator(".p-body"));
    const from = { x: body.x + body.width - 40, y: body.y + 40 };
    await touch("touchStart", from);
    for (const d of [40, 80, 120, 160]) {
      await touch("touchMove", { x: from.x + d, y: from.y + 10 });
      await painted(page);
    }
    await shot(page, "select-touch");
    await touch("touchEnd");
    await expect(marked(page)).toHaveCount(2);
    await page.getByText("bb 0").tap();
    await expect(page.getByText("bb 1")).toBeVisible();
  });
});
