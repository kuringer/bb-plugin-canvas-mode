import { type APIRequestContext, expect, type Page, test } from "@playwright/test";

type Input = Record<string, unknown>;
type State = { sent: { input: { text: string; visibility?: string }[] }[] };

/** One canvas per test, with the test in the role of the agent. */
export async function start(page: Page, request: APIRequestContext) {
  const threadId = `thr_${test.info().testId.slice(-12)}${test.info().retry}`;
  const post = async <R>(path: string, body: object = {}) => (await (await request.post(`/api/${path}`, { data: { threadId, ...body } })).json()) as R;
  await page.goto(`/?t=${threadId}`);
  await expect(page.getByText("The canvas is empty")).toBeVisible();
  return {
    tool: async (name: string, input: Input) => {
      const r = await post<{ text: string; error: boolean }>(`tool/${name}`, { input });
      expect(r.error, r.text).toBe(false);
      return r.text;
    },
    idle: () => post("idle"),
    cancel: (queueId: string) => post(`cancel/${queueId}`),
    say: async (text: string) => {
      await page.getByLabel("Message", { exact: true }).fill(text);
      await page.getByRole("button", { name: "Send" }).click();
      await expect(page.getByLabel("Message", { exact: true })).toHaveValue("");
      const last = (await post<State>("state")).sent.at(-1);
      return { text: last?.input[0]?.text, context: last?.input.find((i) => i.visibility === "agent-only")?.text ?? "" };
    },
  };
}
export const card = (page: Page, name: string) => page.locator(".react-flow__node", { hasText: name });
export const idOf = async (page: Page, name: string) => (await card(page, name).getAttribute("data-id")) ?? "";
export const srcdoc = (page: Page, name: string) => card(page, name).locator("iframe").getAttribute("srcdoc");
/** Whole pixels, as the server stores them. */
export const placeOf = (page: Page, name: string) => card(page, name).evaluate((e) => ((e as HTMLElement).style.transform.match(/-?[\d.]+/g) ?? []).map((n) => Math.round(Number(n))));

/** The view fits itself to new cards with an animation; a drag that starts during it ends elsewhere. */
export async function settled(page: Page) {
  const view = () => page.locator(".react-flow__viewport").evaluate(async (e) => {
    const old = (e as HTMLElement).style.transform;
    await new Promise((r) => setTimeout(r, 250));
    return old === (e as HTMLElement).style.transform;
  });
  await page.waitForTimeout(150);
  await expect.poll(view).toBe(true);
}
