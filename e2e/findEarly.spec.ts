// Keys pressed in the search while the cards are still being read.
import { expect, type Page, test } from "@playwright/test";
import { card, start, text } from "./actions";

const field = (page: Page) => page.getByRole("combobox", { name: "Find on the canvas" });
const selection = (page: Page) => page.locator(".p-find [aria-selected=true]");
const status = (page: Page) => page.locator(".p-find [role=status]");
const PAGE = { name: "Page", html: "<p>smotana 1</p><p>smotana 2</p><p>smotana 3</p>", x: 4000, y: 0, w: 500, h: 400 };

/** The answers of the pages wait until `release`, of all or of those with the words. */
async function hold(page: Page) {
  await page.evaluate(() => {
    const held: MessageEvent[] = [];
    let open: string | null = null;
    addEventListener("message", (e) => {
      if (!e.isTrusted || typeof e.data !== "string" || !e.data.startsWith("canvas-mode:find:") || !/"n":/.test(e.data) || (open !== null && e.data.includes(open))) return;
      e.stopImmediatePropagation();
      held.push(e);
      document.body.dataset.held = String(held.length);
    }, true);
    addEventListener("release", (e) => {
      const words = (e as CustomEvent<string>).detail;
      open = words;
      for (const { data, source, origin } of held) if (data.includes(words)) dispatchEvent(new MessageEvent("message", { data, source, origin }));
    });
  });
}
const release = (page: Page, words = "") => page.evaluate((detail) => dispatchEvent(new CustomEvent("release", { detail })), words);
async function opened(page: Page, pages = 1) {
  await hold(page);
  await page.keyboard.press("ControlOrMeta+f");
  await expect(page.locator("body")).toHaveAttribute("data-held", String(pages));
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

for (const [keys, place] of [[["ArrowDown"], "smotana 1"], [["ArrowUp"], "smotana 3"], [["ArrowDown", "ArrowUp"], "smotana 3"], [["ArrowUp", "ArrowDown"], "smotana 1"]] as const) {
  test(`${keys.join(" + ")} in a search opened again waits for the page`, async ({ page }) => {
    await openedAgain(page);
    for (const key of keys) await page.keyboard.press(key);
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

for (const first of ["one", "two"]) {
  const start2 = async (page: Page) => {
    await start(page, [text("Home", 0), ...["one", "two", "three"].map((n, i) => ({ ...PAGE, name: n, html: `<p>smotana ${n}</p>`, x: 4000 * (i + 1) }))]);
    await opened(page, 3);
    await field(page).fill("smotana");
    await expect(status(page)).toHaveText("");
    await page.waitForTimeout(150);
  };
  test(`ArrowDown and Enter wait for every page, page ${first} comes first`, async ({ page }) => {
    await start2(page);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await release(page, `smotana ${first}`);
    await expect(selection(page)).toContainText(`smotana ${first}`);
    await expect(field(page)).toBeVisible();
    await release(page);
    await expect(page.locator(".p-find")).toHaveCount(0);
    await expect(card(page, "two")).toBeInViewport({ ratio: 0.9 });
  });
  test(`an arrow between the pages adds to the one that waits, page ${first} comes first`, async ({ page }) => {
    await start2(page);
    await page.keyboard.press("ArrowDown");
    await release(page, `smotana ${first}`);
    await expect(selection(page)).toContainText(`smotana ${first}`);
    await page.keyboard.press("ArrowDown");
    await release(page);
    await expect(selection(page)).toContainText("smotana three");
  });
}
