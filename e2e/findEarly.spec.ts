// Keys pressed in the search while the cards are still being read.
import { expect, type Page, test } from "@playwright/test";
import { card, start, text } from "./actions";

const field = (page: Page) => page.getByRole("combobox", { name: "Find on the canvas" });
const selection = (page: Page) => page.locator(".p-find [aria-selected=true]");
const status = (page: Page) => page.locator(".p-find [role=status]");
const PAGE = { name: "Page", html: "<p>smotana 1</p><p>smotana 2</p><p>smotana 3</p>", x: 4000, y: 0, w: 500, h: 400 };

/** The answer of the page waits until `release`. */
async function hold(page: Page) {
  await page.evaluate(() => {
    const held: MessageEvent[] = [];
    const keep = (e: MessageEvent) => {
      if (typeof e.data !== "string" || !e.data.startsWith("canvas-mode:find:") || !/"n":/.test(e.data)) return;
      e.stopImmediatePropagation();
      held.push(e);
      document.body.dataset.held = "";
    };
    addEventListener("message", keep, true);
    addEventListener("release", () => {
      removeEventListener("message", keep, true);
      for (const { data, source, origin } of held) dispatchEvent(new MessageEvent("message", { data, source, origin }));
    }, { once: true });
  });
}
const release = (page: Page) => page.evaluate(() => dispatchEvent(new Event("release")));
async function opened(page: Page) {
  await hold(page);
  await page.keyboard.press("ControlOrMeta+f");
  await expect(page.locator("body")).toHaveAttribute("data-held", "");
}
/** The search is opened again with the words of the last one, which the page has only now. */
async function openedAgain(page: Page) {
  await start(page, [text("Home", 0), { ...PAGE, html: "<p>ordinary</p>" }]);
  await page.keyboard.press("ControlOrMeta+f");
  await field(page).fill("smotana");
  await expect(status(page)).toHaveText("Nothing found");
  await page.keyboard.press("Escape");
  await expect(field(page)).toHaveCount(0);
  await page.frameLocator(".p-frame").frameLocator("iframe").locator("body").evaluate((el, html) => { el.innerHTML = html; }, PAGE.html);
  await opened(page);
  await expect(field(page)).toHaveValue("smotana");
}
const arrived = async (page: Page) => {
  await expect(page.locator(".p-find")).toHaveCount(0);
  await expect(card(page, "Page")).toBeInViewport({ ratio: 0.9 });
};

test("Enter in a search opened again goes to the first place once the page is read", async ({ page }) => {
  await openedAgain(page);
  await page.keyboard.press("Enter");
  await release(page);
  await arrived(page);
});

for (const [key, place] of [["ArrowDown", "smotana 1"], ["ArrowUp", "smotana 3"]] as const) {
  test(`${key} in a search opened again waits for the page`, async ({ page }) => {
    await openedAgain(page);
    await page.keyboard.press(key);
    await release(page);
    await expect(selection(page)).toContainText(place);
  });
}

for (const [keys, place] of [[["ArrowDown"], "smotana 2"], [["ArrowUp"], "smotana 3"], [["ArrowDown", "ArrowDown"], "smotana 3"]] as const) {
  test(`${keys.join(" + ")} after the words waits for the page`, async ({ page }) => {
    await start(page, [text("Home", 0), PAGE]);
    await opened(page);
    await field(page).fill("smotana");
    for (const key of keys) await page.keyboard.press(key);
    await release(page);
    await expect(selection(page)).toContainText(place);
  });
}

test("ArrowDown and Enter after the words wait for the page, Enter closes the search", async ({ page }) => {
  await start(page, [text("Home", 0), PAGE]);
  await opened(page);
  await field(page).fill("smotana");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await release(page);
  await arrived(page);
});

test("keys that wait are forgotten with other words and when nothing is found", async ({ page }) => {
  await start(page, [text("Home", 0), PAGE]);
  await opened(page);
  await field(page).fill("zebra");
  await page.keyboard.press("Enter");
  await field(page).fill("zebra x");
  await page.keyboard.press("Enter");
  await release(page);
  await expect(status(page)).toHaveText("Nothing found");
  await field(page).fill("smotana");
  await expect(selection(page)).toContainText("smotana 1");
  await page.waitForTimeout(600);
  await expect(field(page)).toBeVisible();
});
