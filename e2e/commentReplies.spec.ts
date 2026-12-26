import { expect, type Page, test } from "@playwright/test";
import type { Snapshot } from "../shared/model";
import { add, away, field, mark, start, text } from "./actions";

const dialog = (page: Page) => page.getByRole("dialog");
const button = (page: Page, name: string) => dialog(page).getByRole("button", { name, exact: true });
const pin = (page: Page) => page.locator(".p-pin");
const sample = { name: "Proposal", text: "# Original title\n\nFirst\n\nSecond", w: 440, h: 320 };
async function send(page: Page) {
  const a = await start(page, [sample]);
  await page.keyboard.press("c");
  await page.locator(".p-text h2").click();
  await field(page).fill("Shorter?");
  await button(page, "Send now").click();
  await expect(pin(page)).toHaveAttribute("data-state", "working");
  return a;
}

test("Send now takes every draft but not selected cards or composer text", async ({ page }) => {
  const a = await start(page, [sample, text("Other", 480)]);
  await mark(page, ["Other"]);
  const message = page.getByLabel("Message", { exact: true });
  await message.fill("Not yet");
  await page.locator(".p-comment-mode").click();
  await page.locator(".p-text p").first().click();
  await add(page, "Paragraph", "One");
  await page.locator(".p-text p").last().click();
  await field(page).fill("Two");
  await field(page).press("Shift+Enter");
  await field(page).pressSequentially("lines");
  await expect(button(page, "Send now")).toHaveAttribute("aria-keyshortcuts", "Meta+Enter Control+Enter");
  await field(page).press("Meta+Enter");
  await expect(page.locator(".p-pin[data-state=working]")).toHaveCount(2);
  const { sent } = await a.state();
  expect(sent).toHaveLength(1);
  expect(sent[0]?.input[0]?.text).toBe("Comment 1: One\nComment 2: Two lines");
  expect(sent[0]?.input[1]?.text).not.toContain("Selected");
  expect(sent[0]?.input[1]?.text).toContain("  > Two\n  > lines");
  await expect(message).toHaveValue("Not yet");
  await expect(page.locator("article[data-selected]")).toContainText("Other");
});

test("working pin is read-only, confirmed change keeps its quote, and Reply can be cancelled or saved", async ({ page }) => {
  const a = await send(page);
  await pin(page).focus();
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeFocused();
  await expect(dialog(page)).toContainText("Shorter?");
  await expect(dialog(page)).toContainText("Agent is working");
  await expect(dialog(page).locator("textarea")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(pin(page)).toBeFocused();
  await a.update(0, { text: "# New" });
  await a.tool("canvas_mode_reply", { items: [{ comment: 1, text: "Changed <b>title</b>." }] });
  await a.idle();
  await expect(pin(page)).toHaveAttribute("data-changed", "true");
  await expect(pin(page)).toHaveText("✓");
  await expect(pin(page)).not.toHaveAttribute("data-seen");
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toBeFocused();
  await expect(dialog(page)).toContainText("Original title");
  await expect(dialog(page)).toContainText("Changed <b>title</b>.");
  await expect(pin(page)).toHaveAttribute("data-seen", "true");
  await page.keyboard.press("Tab");
  await expect(button(page, "Clear")).toBeFocused();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveValue("");
  await expect(dialog(page)).toContainText("Changed <b>title</b>.");
  await field(page).fill("Not this");
  await button(page, "Cancel").click();
  await expect(pin(page)).toBeFocused();
  await expect(pin(page)).toHaveAttribute("data-state", "done");
  await pin(page).click();
  await expect(dialog(page)).toContainText("Shorter?");
  await button(page, "Reply").click();
  await field(page).fill("Try two words");
  await field(page).press("Enter");
  await expect(page.locator(".p-chip")).toContainText("Try two words");
  await expect(pin(page)).toHaveText("1");
  await pin(page).click();
  await expect(button(page, "Delete")).toBeVisible();
  await expect(button(page, "Save")).toBeVisible();
  await expect(dialog(page)).toContainText("Changed <b>title</b>.");
  await field(page).press("Control+Enter");
  await expect(pin(page)).toHaveAttribute("data-state", "working");
  expect((await a.state()).sent[1]?.input[0]?.text).toBe("Comment 1: Try two words");
});

test("keys pressed over an answer do not touch the selected card; a reply outlives the answer it belongs to", async ({ page }) => {
  const a = await send(page);
  await a.tool("canvas_mode_reply", { items: [{ comment: 1, text: "Which one?" }] });
  await a.idle();
  await page.keyboard.press("v");
  await page.locator(".p-head").click();
  await expect(page.locator("article[data-selected]")).toHaveCount(1);
  await pin(page).click();
  await expect(dialog(page)).toBeFocused();
  for (const key of ["Backspace", "Delete", "Enter"]) await page.keyboard.press(key);
  // There is nothing to wait for: no card may go or open.
  await page.waitForTimeout(300);
  await expect(page.locator(".react-flow__node")).toHaveCount(1);
  await expect(page.locator(".p-full")).toHaveCount(0);
  await expect(pin(page)).toHaveAttribute("data-seen", "true");
  await button(page, "Reply").click();
  await field(page).fill("The first");
  const next = await a.post<object>("rpc/compose", { selected: [] });
  await a.post("rpc/sent", { ...next, selected: [] });
  await expect(pin(page)).toHaveCount(0);
  await field(page).press("Enter");
  await expect(page.locator(".p-chip")).toContainText("The first");
});

test("neutral answers survive sends until read, scroll on a phone, and close without clearing", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const a = await send(page);
  const answer = "Which version should I keep?\n".repeat(16).trim();
  await a.tool("canvas_mode_reply", { items: [{ comment: 1, text: answer }] });
  await a.idle();
  await expect(pin(page)).toHaveAttribute("data-state", "done");
  await expect(pin(page)).not.toHaveAttribute("data-changed");
  await expect(pin(page)).toHaveAccessibleName(/Unread, answer/);
  expect((await a.say("Next")).context).not.toContain("Shorter?");
  await pin(page).click();
  await expect(pin(page)).toHaveAccessibleName(/Read, answer/);
  const words = dialog(page).locator(".p-answer");
  await expect(words).toHaveText(answer);
  expect(await words.evaluate((e) => e.scrollHeight > e.clientHeight)).toBe(true);
  await page.keyboard.press("Tab");
  await expect(words).toBeFocused();
  await page.keyboard.press("PageDown");
  await expect.poll(() => words.evaluate((e) => e.scrollTop)).toBeGreaterThan(0);
  expect(await dialog(page).evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await away(page);
  await expect(dialog(page)).toHaveCount(0);
  await expect(pin(page)).toBeVisible();
  await a.say("Continue");
  await expect(pin(page)).toHaveCount(0);
});

test("reading a pin at the snapshot limit does not close the answer when the next unread pin appears", async ({ page }) => {
  const a = await start(page, [sample]);
  const { artifacts } = await a.post<Snapshot>("rpc/canvas");
  const anchor = { kind: "point", label: "Point", key: "", quote: "", rev: 1, x: 25, y: 25 };
  for (const count of [50, 1]) {
    for (let i = 0; i < count; i++) await a.post("rpc/putComment", { draft: { artifactId: artifacts[0]?.id, text: "Question", anchor } });
    const request = await a.post<object>("rpc/compose", { selected: [] });
    await a.post("rpc/sent", { ...request, selected: [] });
    await a.tool("canvas_mode_reply", { items: Array.from({ length: count }, (_, i) => ({ comment: count === 1 ? 51 : i + 1, text: "Answer" })) });
    await a.idle();
  }
  const last = page.getByRole("button", { name: /^Comment 51: Unread, answer/ });
  await last.click();
  await expect(last).toHaveCount(0);
  await expect(dialog(page)).toContainText("Answer");
  await button(page, "Reply").click();
  await field(page).fill("Again");
  await field(page).press("Enter");
  await expect(page.locator(".p-chip")).toContainText("Again");
});

test("an accepted message without a receipt stops every waiting Send now", async ({ page }) => {
  await start(page, [{ ...sample, text: "One\n\nTwo\n\nThree" }]);
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  const requests: string[] = [];
  await page.route("**/api/send", async (r) => {
    requests.push(r.request().postDataJSON().request.input[0].text);
    if (requests.length === 1) await held;
    await r.continue();
  });
  await page.route("**/api/rpc/sent", (r) => r.abort());
  await page.keyboard.press("c");
  try {
    for (const [i, words] of ["One", "Two", "Three"].entries()) {
      await page.locator(".p-text p").nth(i).click();
      await field(page).fill(words);
      await button(page, "Send now").click();
      await expect(page.locator(".p-chip")).toHaveCount(i + 1);
      await expect.poll(() => requests.length).toBe(1);
    }
  } finally { release(); }
  await expect(page.getByText("Check the previous message before sending again")).toBeVisible();
  // There is nothing to wait for: no other message may go out.
  await page.waitForTimeout(500);
  expect(requests).toEqual(["Comment 1: One"]);
  await expect(page.locator(".p-chip")).toHaveCount(3);
});

for (const fail of [false, true]) test(`another Send now during delivery saves immediately, then sends once (second fails: ${fail})`, async ({ page }) => {
  const a = await start(page, [sample]);
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  const requests: string[] = [];
  await page.route("**/api/send", async (r) => {
    requests.push(r.request().postDataJSON().request.input[0].text);
    if (requests.length === 1) await held;
    else if (fail) return r.abort();
    await r.continue();
  });
  await page.keyboard.press("c");
  try {
    for (const [i, words] of ["Quick", "Quicker"].entries()) {
      await page.locator(".p-text p").nth(i).click();
      await field(page).fill(words);
      await button(page, "Send now").click();
      await expect(page.locator(".p-chip")).toHaveCount(i + 1);
      await expect.poll(() => requests.length).toBe(1);
    }
    expect((await a.post<Snapshot>("rpc/canvas")).comments.map((c) => c.text)).toEqual(["Quick", "Quicker"]);
    await expect(page.getByRole("alert")).toHaveCount(0);
  } finally { release(); }
  if (fail) {
    await expect(page.getByRole("alert")).toContainText("The message was not sent");
    await page.reload();
    await expect(page.locator(".p-chip")).toContainText("Quicker");
  } else {
    await expect(page.locator(".p-pin[data-state=working]")).toHaveCount(2);
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
  expect(requests).toEqual(["Comment 1: Quick", "Comment 2: Quicker"]);
});
