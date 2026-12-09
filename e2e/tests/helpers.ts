import { expect, type Page } from "@playwright/test";

export const GATEWAY_URL = process.env.GATEWAY_URL ?? "http://127.0.0.1:8080";
export const FAKE_URL = process.env.FAKE_UPSTREAM_URL ?? "http://127.0.0.1:9000";
export const PASSWORD = "E2e-password-1234";
export const MEMBER = "member@e2e.test";

function env(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set: run the tests through e2e/run.sh`);
  return v;
}

/** One request the fake model API received. */
export interface UpstreamCall {
  path: string;
  model: string;
  stream: boolean;
  user: string;
  status: number;
  aborted: boolean;
  kind?: "chat" | "classifier";
  images: number;
}

export async function upstreamLog(): Promise<UpstreamCall[]> {
  const r = await fetch(`${FAKE_URL}/_log`);
  return (await r.json()) as UpstreamCall[];
}

/** One row of the gateway's usage log, as the admin CSV export gives it. */
export type UsageEvent = Record<string, string>;

export async function usageEvents(): Promise<UsageEvent[]> {
  const r = await fetch(`${GATEWAY_URL}/admin/api/events.csv`, {
    headers: { authorization: `Bearer ${env("GATEWAY_ADMIN_TOKEN")}` },
  });
  expect(r.status).toBe(200);
  const text = (await r.text()).replace(/^﻿/, "");
  const [head, ...lines] = text.split("\n").filter(Boolean);
  const cols = head.split(",");
  return lines.map((line) => {
    // Values in this test never contain commas or quotes except route_reason/error, which come last-ish;
    // parse quoted cells properly anyway.
    const cells: string[] = [];
    let cur = "";
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (quoted) {
        if (c === '"' && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else if (c === '"') quoted = false;
        else cur += c;
      } else if (c === '"') quoted = true;
      else if (c === ",") {
        cells.push(cur);
        cur = "";
      } else cur += c;
    }
    cells.push(cur);
    return Object.fromEntries(cols.map((c, i) => [c, cells[i] ?? ""]));
  });
}

export async function adminApi(method: string, path: string, body?: unknown) {
  const r = await fetch(`${GATEWAY_URL}${path}`, {
    method,
    headers: { authorization: `Bearer ${env("GATEWAY_ADMIN_TOKEN")}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  expect(r.status, `${method} ${path}`).toBe(200);
  return r.json();
}

/** The model list the gateway offers to LibreChat. */
export async function gatewayModels(): Promise<string[]> {
  const r = await fetch(`${GATEWAY_URL}/v1/models`, { headers: { authorization: `Bearer ${env("GATEWAY_API_KEY")}` } });
  expect(r.status).toBe(200);
  const body = (await r.json()) as { data: { id: string }[] };
  return body.data.map((m) => m.id);
}

export async function login(page: Page, email = MEMBER) {
  await page.goto("/login", { waitUntil: "load" });
  await page.fill("#email", email);
  await page.fill("#password", PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/c\//);
  // The terms modal appears once per user.
  const accept = page.getByRole("button", { name: "I accept", exact: true });
  await accept.click({ timeout: 5_000 }).catch(() => undefined);
  await expect(page.getByTestId("model-selector-button")).toBeVisible();
}

export async function newChat(page: Page) {
  await page.goto("/c/new", { waitUntil: "load" });
  await expect(page.getByTestId("model-selector-button")).toBeVisible();
}

/** Picks "Auto" (the model spec) or a model under the Home AI endpoint. */
export async function selectModel(page: Page, model: string) {
  await page.getByTestId("model-selector-button").click();
  if (model === "auto") {
    await page.getByRole("option").filter({ hasText: "Picks the cheapest model" }).click();
  } else {
    await page.getByRole("option", { name: "Home AI", exact: true }).click();
    await page.getByRole("option", { name: model, exact: true }).click();
  }
  await expect(page.getByTestId("model-selector-button")).toContainText(model === "auto" ? "Auto" : model);
}

export async function listedModels(page: Page): Promise<string[]> {
  await page.getByTestId("model-selector-button").click();
  await page.getByRole("option", { name: "Home AI", exact: true }).click();
  const names = await page.getByRole("option").allInnerTexts();
  await page.keyboard.press("Escape");
  return names.map((n) => n.split("\n")[0].trim()).filter((n) => n && n !== "Home AI" && !n.startsWith("Auto"));
}

/** Sends a message and waits until the answer has finished streaming. Returns the conversation id. */
export async function send(page: Page, text: string): Promise<string> {
  const box = page.getByTestId("text-input").or(page.locator("textarea:visible")).first();
  await box.click();
  await box.fill(text);
  await page.getByTestId("send-button").click();
  await page.waitForURL(/\/c\/[0-9a-f-]{36}/);
  // While the answer streams the send button is replaced by a stop button.
  await expect(page.getByTestId("send-button")).toBeVisible({ timeout: 60_000 });
  return page.url().split("/c/")[1].split(/[?#]/)[0];
}

/** Waits for the gateway to log the chat call of a conversation (the log is written after the answer). */
export async function chatEvents(conversationId: string, count = 1): Promise<UsageEvent[]> {
  let rows: UsageEvent[] = [];
  await expect
    .poll(
      async () => {
        rows = (await usageEvents()).filter((e) => e.conversation_id === conversationId && e.kind === "chat");
        return rows.length;
      },
      { timeout: 15_000 },
    )
    .toBeGreaterThanOrEqual(count);
  return rows;
}

/** An answer in the message list (the screen-reader live region repeats it, so take the first). */
export function answer(page: Page, text: string | RegExp) {
  return page.getByText(text).first();
}
