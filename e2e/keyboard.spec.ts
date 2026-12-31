// A page that takes the focus by itself, again and again: no letter of the user may get lost.
import { expect, type Page, test } from "@playwright/test";
import { box, card, start } from "./actions";

const greedy = (take: string) => `<!doctype html><h1>Greedy</h1><input id="i" value="x"><label id="l" for="i">Name</label><form id="f"><input required></form><div id="p" popover><input autofocus></div><dialog id="d"><input></dialog><script>setInterval(()=>{${take}},7)</script>`;
const WAYS = { window: "window.focus()", field: "i.focus()", select: "i.select()", dialog: "d.close();d.showModal()", label: "l.click()", popover: "p.hidePopover();p.showPopover()", validation: "f.reportValidity()" };
const WORDS = "secret message to the agent, written fast";
const message = (page: Page) => page.getByLabel("Message", { exact: true });
const inner = (page: Page) => page.locator(".p-full").frameLocator("iframe").frameLocator("iframe");

for (const [way, take] of Object.entries(WAYS)) {
  test(`${way}: on the canvas and in the full view`, async ({ page }) => {
    await start(page, [{ name: "Greedy", html: greedy(take) }]);
    await message(page).click();
    await page.keyboard.type(WORDS);
    await expect(message(page)).toHaveValue(WORDS);
    await message(page).fill("");

    await card(page, "Greedy").locator(".p-head").dblclick();
    await expect(inner(page).locator("#i")).toHaveValue("x");
    const at = await box(page.locator(".p-full iframe"));
    // The pointer rests on the page.
    await page.mouse.move(at.x + 200, at.y + 200, { steps: 3 });
    await message(page).focus();
    await page.keyboard.type(WORDS);
    await expect(message(page)).toHaveValue(WORDS);
    await expect(inner(page).locator("#i")).toHaveValue("x");
  });
}

const FORM = `<!doctype html><button id="b" onpointerdown="one.focus();event.preventDefault()">First</button><button id="c" onclick="two.focus()">Second</button><button id="e" onmousedown="event.preventDefault()" onclick="three.focus()">Third</button><button id="g" onmousedown="event.preventDefault()" onclick="setTimeout(()=>one.focus(),50)">Later</button><input id="one"><input id="two"><input id="three">`;

test("after a click the page moves the focus as it likes", async ({ page }) => {
  await start(page, [{ name: "Form", html: FORM }]);
  await card(page, "Form").locator(".p-head").dblclick();
  await inner(page).locator("#b").click();
  await page.keyboard.type("ab");
  await expect(inner(page).locator("#one")).toHaveValue("ab");
  await inner(page).locator("#c").click();
  await page.keyboard.type("cd");
  await expect(inner(page).locator("#two")).toHaveValue("cd");
});

for (const [button, field] of [["#e", "#three"], ["#g", "#one"]] as const) test(`the first click, on a button that cancels the press (${button})`, async ({ page }) => {
  await start(page, [{ name: "Form", html: FORM }]);
  await card(page, "Form").locator(".p-head").dblclick();
  // In the first 0.1 s the card still grows and the button slips away under a held pointer. No hand is that fast.
  await page.locator(".p-full-area").evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  await message(page).focus();
  // As long as a hand holds it.
  await inner(page).locator(button).click({ delay: 100 });
  await expect(inner(page).locator(field)).toBeFocused();
  await page.keyboard.type("ef");
  await expect(inner(page).locator(field)).toHaveValue("ef");
  await expect(message(page)).toHaveValue("");
});
