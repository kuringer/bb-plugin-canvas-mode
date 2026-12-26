// The page of a card has the keyboard: the keys of the canvas still work, what the page needs stays in the page.
import { expect, type Page, test } from "@playwright/test";
import { card, start } from "./actions";

const HTML = `<!doctype html><h1>Dunes</h1><div style="height:3000px">long</div><button>Spin</button>
  <input aria-label="Field"><textarea aria-label="Area"></textarea><select aria-label="Pick"><option>one<option>cat</select><div contenteditable aria-label="Rich">rich</div>`;
const comment = (page: Page) => page.getByRole("button", { name: /^Comment/ });
const inside = (page: Page) => page.locator(".p-full").frameLocator("iframe").frameLocator("iframe");
const live = async (page: Page, html = HTML) => {
  const agent = await start(page, [{ name: "Dunes", html }]);
  await card(page, "Dunes").locator(".p-shield").dblclick();
  await expect(inside(page).locator("h1")).toBeVisible();
  return agent;
};
/** The browser gives the key to the page only when its frame has the focus. */
const inFrame = (page: Page) => page.evaluate(() => document.activeElement?.tagName === "IFRAME");
/** A letter leaves the page a moment later; nothing may come. */
const quiet = (page: Page) => page.waitForTimeout(200);

test("C turns comments on and off after a click and a scroll in the page", async ({ page }) => {
  await live(page);
  await inside(page).locator("h1").click();
  await page.mouse.wheel(0, 400);
  expect(await inFrame(page)).toBe(true);
  await page.keyboard.press("c");
  await expect(comment(page)).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("c");
  await expect(comment(page)).toHaveAttribute("aria-pressed", "false");
  await inside(page).locator("h1").click();
  await page.keyboard.press("Escape");
  await expect(page.locator(".p-full")).toHaveCount(0);
});

test("Tab towards a page leaves the keys of the canvas usable", async ({ page }) => {
  await start(page, [{ name: "Dunes", html: HTML }]);
  await card(page, "Dunes").locator(".p-head").click();
  for (const on of ["true", "false"]) {
    await page.keyboard.press("Tab");
    await quiet(page);
    await page.keyboard.press("c");
    await expect(comment(page)).toHaveAttribute("aria-pressed", on);
  }
  await card(page, "Dunes").locator(".p-shield").dblclick();
  await comment(page).click();
  await page.keyboard.press("Shift+Tab");
  await quiet(page);
  await page.keyboard.press("Escape");
  await expect(comment(page)).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".p-full")).toBeVisible();
});

test("writing in the page, a held key and other shortcuts stay in the page", async ({ page }) => {
  await live(page);
  for (const name of ["Field", "Area", "Pick", "Rich"]) {
    await inside(page).getByLabel(name).focus();
    await page.keyboard.press("c");
    await quiet(page);
    await expect(comment(page)).toHaveAttribute("aria-pressed", "false");
  }
  await expect(inside(page).getByLabel("Field")).toHaveValue("c");
  await expect(inside(page).getByLabel("Pick")).toHaveValue("cat");
  await inside(page).locator("h1").click();
  for (const key of ["Control+c", "Meta+c", "Alt+c", "x", "Control+Escape"]) await page.keyboard.press(key);
  await quiet(page);
  await expect(comment(page)).toHaveAttribute("aria-pressed", "false");
  // Held: only the first press counts.
  await page.keyboard.down("c");
  await expect(comment(page)).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.down("c");
  await page.keyboard.down("c");
  await page.keyboard.up("c");
  await quiet(page);
  await expect(comment(page)).toHaveAttribute("aria-pressed", "true");
});

test("Escape always leaves the page, also from a field and when the page used it", async ({ page }) => {
  await live(page, "<!doctype html><h1>Form</h1><input aria-label='Field'><script>addEventListener('keydown',e=>e.preventDefault(),true)</script>");
  await inside(page).getByLabel("Field").click();
  await page.keyboard.press("Escape");
  await expect(page.locator(".p-full")).toHaveCount(0);
});

test("a key the page used is the page's, also when it listens last", async ({ page }) => {
  await live(page, "<!doctype html><h1>Game</h1><script>window.hits=0;addEventListener('keydown',e=>{if(e.key==='c'){hits++;e.preventDefault()}})</script>");
  await inside(page).locator("h1").click();
  await page.keyboard.press("c");
  await quiet(page);
  expect(await inside(page).locator("h1").evaluate(() => (window as unknown as { hits: number }).hits)).toBe(1);
  await expect(comment(page)).toHaveAttribute("aria-pressed", "false");
  expect(await inFrame(page)).toBe(true);
});

test("a page without the keyboard, or with a key of its own, moves nothing", async ({ page }) => {
  const say = (data: string) => `parent.parent.postMessage(${JSON.stringify(data)},'*')`;
  await live(page, `<!doctype html><h1>Page</h1><button onclick="${say("canvas-mode:key:Delete").replaceAll('"', "&quot;")}">other</button><script>addEventListener('message',e=>{if(e.data==='go')${say("canvas-mode:key:c")}})</script>`);
  await inside(page).getByRole("button", { name: "other" }).click();
  await page.getByLabel("Message", { exact: true }).focus();
  await inside(page).locator("h1").evaluate(() => window.postMessage("go", "*"));
  await quiet(page);
  await expect(comment(page)).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".p-full")).toBeVisible();
  await expect(page.getByLabel("Message", { exact: true })).toBeFocused();
});
