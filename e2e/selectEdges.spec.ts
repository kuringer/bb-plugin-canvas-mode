// Marking cards next to everything else that wants a click, a key or a finger.
import { expect, type Page, test } from "@playwright/test";
import { beginFrame, box, card, marked, node, painted, placeOf, settled, shot, start, text, three } from "./actions";

const long = { ...text("Long", 0), text: `# Long\n\n${"line\n\n".repeat(80)}` };
const view = (page: Page) => page.locator(".react-flow__viewport").evaluate((e: HTMLElement) => (e.style.transform.match(/-?[\d.]+/g) ?? []).map(Number));
const click = (page: Page, name: string, ...modifiers: "Shift"[]) => card(page, name).locator(".p-body").click({ modifiers });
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
  const one = await placeOf(page, "One"), third = await placeOf(page, "Three");
  await click(page, "One");
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => placeOf(page, "One")).not.toEqual(one);
  // The card that is taken out had the focus: the next one gets it.
  await click(page, "Three", "Shift");
  await click(page, "One", "Shift");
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
  await beginFrame(page, "One", "Two");
  await expect(marked(page)).toHaveCount(2);
  await page.keyboard.press("s");
  await expect(page.locator(".p-select-box")).toBeVisible();
  await page.mouse.up();
  await expect(page.locator(".p-select-box")).toBeHidden();
  await expect(page.getByRole("button", { name: "Select", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(marked(page)).toHaveCount(2);
});

test("tool shortcuts stay letters in menus and fields", async ({ page }) => {
  await start(page, three);
  await page.keyboard.press("h");
  await page.getByRole("option", { name: "Sonnet" }).focus();
  await page.keyboard.press("s");
  await painted(page);
  await expect(page.locator(".p-tools [aria-pressed=true]")).toHaveAccessibleName("Hand");
  for (const html of ['<div id="t" contenteditable="plaintext-only">x</div>', '<div id="t" contenteditable="">x</div>', '<div id="t" role="textbox" tabindex="0">x</div>', '<select id="t"><option>a<option>s</select>']) {
    await page.locator(".p-dock").evaluate((dock, h) => { dock.querySelector("#t")?.remove(); dock.insertAdjacentHTML("afterbegin", h); }, html);
    await page.locator("#t").focus();
    for (const key of ["s", "v", "c"]) await page.keyboard.press(key);
    await painted(page);
    await expect(page.locator(".p-tools [aria-pressed=true]"), html).toHaveAccessibleName("Hand");
  }
});

test("Shift marks a card instead of opening the link in it", async ({ page }) => {
  await start(page, three);
  await card(page, "One").locator(".p-text").evaluate((e) => e.insertAdjacentHTML("afterbegin", '<a href="#gone" style="display:block">link</a>'));
  const url = page.url();
  await page.getByRole("link", { name: "link" }).click({ modifiers: ["Shift"] });
  await expect(marked(page)).toHaveCount(1);
  expect(page.url()).toBe(url);
});

test("a wheel in a frame moves the canvas, also over a marked long card", async ({ page }) => {
  await start(page, [long, text("Two", 320)]);
  await click(page, "Long");
  const b = await box(node(page, "Long")), before = await view(page);
  await page.mouse.move(b.x - 20, b.y - 20);
  await page.mouse.down();
  await page.mouse.move(b.x + 60, b.y + 80, { steps: 4 });
  await painted(page);
  await page.mouse.wheel(0, 60);
  await expect.poll(() => view(page)).not.toEqual(before);
  expect(await card(page, "Long").locator(".p-scroll").evaluate((e) => e.scrollTop)).toBe(0);
});

test("a key on a button of bb works after a frame ended by a window switch", async ({ page }) => {
  await start(page, three);
  await outside(page);
  const a = await box(node(page, "One"));
  await page.mouse.move(a.x - 20, a.y - 20);
  await page.mouse.down();
  await page.mouse.move(a.x + 40, a.y + 40, { steps: 4 });
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(page.locator(".p-select-box")).toBeHidden();
  await page.getByText("bb 0").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("bb 1")).toBeVisible();
});

test("a click into the text of an open note keeps the group", async ({ page }) => {
  await start(page, three);
  await click(page, "One");
  await click(page, "Three", "Shift");
  await page.getByRole("button", { name: "Add a note", exact: true }).click();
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
  test("a finger moves a card without drawing a frame, and the next tap elsewhere is not lost", async ({ page }) => {
    await start(page, [long, text("Two", 320), text("Three", 640)]);
    await outside(page);
    const before = await placeOf(page, "Long");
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
    await expect(page.locator(".p-select-box")).toBeHidden();
    await expect.poll(() => placeOf(page, "Long")).not.toEqual(before);
    await page.getByText("bb 0").tap();
    await expect(page.getByText("bb 1")).toBeVisible();
  });
});
