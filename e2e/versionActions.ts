import type { Page } from "@playwright/test";
import { type Agent, saved } from "./actions";

export const panel = (page: Page) => page.getByRole("complementary", { name: "Versions" });
export const rows = (page: Page) => panel(page).getByRole("option");
export const picked = (page: Page) => panel(page).locator("[aria-selected=true]");
export const full = (page: Page) => page.locator(".p-full");
export const pair = (page: Page) => page.getByRole("button", { name: /^Side by side/ });
export const putBack = (page: Page, n: number) => page.getByRole("button", { name: `Put version ${n} back` });
/** The agent writes the card again, whatever it is now. */
export async function rewrite(a: Agent, title: string, patch: object) {
  const { id, rev } = await saved(a, title);
  await a.tool("canvas_mode_update", { id, rev, ...patch });
}
export const pick = (page: Page, n: number) => rows(page).filter({ hasText: `v${n}` }).click();
