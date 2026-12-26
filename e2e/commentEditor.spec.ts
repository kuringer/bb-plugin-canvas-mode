// What the user types into a comment is never lost by accident.
import { expect, test } from "@playwright/test";
import { add, away, field, start } from "./actions";

test("review: send waits for the typed second comment even with slow storage", async ({ page }) => {
  const a = await start(page, [{ name: "Text", text: "First\n\nSecond" }]);
  await page.keyboard.press("c");
  await page.locator(".p-text p").first().click();
  await add(page, "Paragraph 1", "First comment");
  await page.locator(".p-text p").last().click();
  await field(page).fill("Second comment");
  await page.route("**/api/rpc/putComment", async (r) => { await page.waitForTimeout(300); await r.continue(); });
  await page.locator(".p-send-comments button").click();
  await expect.poll(async () => (await a.state()).sent.length).toBe(1);
  expect((await a.state()).sent[0]?.input[1]?.text).toContain("Second comment");
  expect((await a.state()).sent[0]?.input[0]?.text).toBe("Comment 1: First comment\nComment 2: Second comment");
  await expect(page.locator(".p-pin[data-state=working]")).toHaveCount(2);
});

test("review: click away saves, Escape and Cancel discard", async ({ page }) => {
  await start(page, [{ name: "Text", text: "First" }]);
  await page.keyboard.press("c");
  await page.locator(".p-text p").click();
  await field(page).fill("Save me");
  await away(page);
  await expect(page.locator(".p-chip")).toContainText("Save me");
  await page.locator(".p-chip-go").click();
  await field(page).fill("No");
  await field(page).press("Escape");
  await page.locator(".p-chip-go").click();
  await expect(field(page)).toHaveValue("Save me");
  await field(page).fill("Nor this");
  await page.getByText("Cancel", { exact: true }).click();
  await page.reload();
  await expect(page.locator(".p-chip")).toContainText("Save me");
});

test("a card deleted elsewhere does not take the words the user is typing", async ({ page }) => {
  const a = await start(page, [{ name: "Text", text: "Paragraph" }, { name: "Other", text: "Second" }]);
  const [first] = (await a.post<{ artifacts: { id: string }[] }>("rpc/canvas")).artifacts;
  await page.keyboard.press("c");
  await page.locator(".p-text p").first().click();
  await field(page).fill("Words not saved yet");
  await a.post("rpc/remove", { ids: [first?.id] });
  await expect(page.locator("article")).toHaveCount(1);
  await expect(page.getByRole("dialog")).toContainText("The card was deleted");
  await expect(page.getByRole("dialog").getByRole("button", { name: "Add" })).toBeDisabled();
  await page.locator(".p-text p").first().click(); // another part does not replace the words
  await expect(field(page)).toHaveValue("Words not saved yet");
  await a.post("rpc/restore", { ids: [first?.id] });
  await page.getByRole("dialog").getByRole("button", { name: "Add" }).click();
  await expect(page.locator(".p-chip")).toContainText("Words not saved yet");
  await page.locator(".p-chip-go").click();
  await a.post("rpc/remove", { ids: [first?.id] }); // nothing unsaved: the editor goes with the card
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
