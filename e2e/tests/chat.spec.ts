import { expect, test, type Page } from "@playwright/test";
import {
  adminApi,
  answer,
  chatEvents,
  GATEWAY_URL,
  gatewayModels,
  listedModels,
  login,
  MEMBER,
  newChat,
  selectModel,
  send,
  upstreamLog,
  usageEvents,
} from "./helpers";

// One logged-in member walks through the whole chain:
// browser -> LibreChat -> gateway (budget, router, fallback, usage log) -> provider SDK -> fake model API.
test.describe.configure({ mode: "serial" });

let page: Page;

test.beforeAll(async ({ browser }) => {
  await fetch(`${process.env.FAKE_UPSTREAM_URL ?? "http://127.0.0.1:9000"}/_reset`, { method: "POST" });
  page = await browser.newPage();
  await login(page);
});

test.afterAll(async () => {
  await page?.close();
});

test("the model selector shows Auto and every model the gateway offers", async () => {
  await newChat(page);
  await expect(page.getByTestId("model-selector-button")).toContainText("Auto");
  const fromGateway = (await gatewayModels()).filter((m) => m !== "auto");
  const inUi = await listedModels(page);
  expect(inUi).toEqual(expect.arrayContaining(fromGateway));
});

test("Auto answers a simple question with the cheapest model, and the call is logged", async () => {
  await newChat(page);
  await selectModel(page, "auto");
  const question = "What is the capital of France?";
  const convo = await send(page, question);
  await expect(answer(page, `FAKE claude-haiku-5-5: ${question}`)).toBeVisible();

  const [ev] = await chatEvents(convo);
  expect(ev).toMatchObject({
    user_email: MEMBER,
    requested_model: "auto",
    provider: "anthropic",
    model: "claude-haiku-5-5",
    tier: "simple",
    status: "ok",
  });
  expect(ev.user_id).toMatch(/^[0-9a-f]{24}$/);
  expect(Number(ev.input_tokens)).toBeGreaterThan(0);
  expect(Number(ev.output_tokens)).toBeGreaterThan(0);
  expect(Number(ev.cost_usd)).toBeGreaterThan(0);
  // The router's classifier call is logged too.
  const router = (await usageEvents()).filter((e) => e.conversation_id === convo && e.kind === "router");
  expect(router.length).toBe(1);
});

test("Auto sends a hard task to the strongest model", async () => {
  await newChat(page);
  const question = "[hard] Prove that there are infinitely many primes.";
  const convo = await send(page, question);
  await expect(answer(page, `FAKE claude-opus-5-5: ${question}`)).toBeVisible();
  const [ev] = await chatEvents(convo);
  expect(ev).toMatchObject({ model: "claude-opus-5-5", tier: "hard", status: "ok" });
});

test("a model picked by hand is used, and the follow-up stays in the same conversation", async () => {
  await newChat(page);
  await selectModel(page, "gemini-3.8-flash");
  const convo = await send(page, "Hello Gemini");
  await expect(answer(page, "FAKE gemini-3.8-flash: Hello Gemini")).toBeVisible();
  const again = await send(page, "And a second question");
  expect(again).toBe(convo);
  await expect(answer(page, "FAKE gemini-3.8-flash: And a second question")).toBeVisible();

  const rows = await chatEvents(convo, 2);
  for (const ev of rows) {
    expect(ev).toMatchObject({ requested_model: "gemini-3.8-flash", provider: "google", model: "gemini-3.8-flash", status: "ok" });
  }
});

test("when Claude is overloaded the answer comes from Gemini", async () => {
  await newChat(page);
  await selectModel(page, "auto");
  const question = "[overload] Say hi";
  const convo = await send(page, question);
  await expect(answer(page, `FAKE gemini-3.5-flash-lite: ${question}`)).toBeVisible();
  // Both attempts are logged: the failed Claude call and the Gemini answer.
  const [failed, ok] = await chatEvents(convo, 2);
  expect(failed).toMatchObject({ provider: "anthropic", model: "claude-haiku-5-5", status: "error", cost_usd: "0" });
  expect(ok).toMatchObject({ provider: "google", model: "gemini-3.5-flash-lite", status: "ok" });
  expect(ok.route_reason).toContain("fallback");
  const overloaded = (await upstreamLog()).filter((c) => c.user === question && c.status === 529);
  expect(overloaded.length).toBeGreaterThan(0);
});

test("the conversation gets a title in the sidebar", async () => {
  // LibreChat asks the gateway for a title after the first answer (titleModel in librechat.yaml).
  await newChat(page);
  const convo = await send(page, "Tell me about the moon");
  await expect(answer(page, "FAKE claude-haiku-5-5: Tell me about the moon")).toBeVisible();
  await expect(page.locator("nav").getByText("Fake title").first()).toBeVisible();
  // The title call is paid for too: it is logged for the member, as a title and not as a chat.
  await expect
    .poll(async () => (await usageEvents()).filter((e) => e.conversation_id === convo && e.kind === "title").length)
    .toBe(1);
  expect(await chatEvents(convo)).toHaveLength(1);
});

test("over the monthly budget: block stops, downgrade gives the cheap model", async () => {
  const userId = (await usageEvents()).find((e) => e.user_email === MEMBER)!.user_id;
  try {
    // Block: the member gets the explanation and nothing reaches the model API.
    await adminApi("PUT", `/admin/api/budgets/${userId}`, { email: MEMBER, monthlyUsd: 0, mode: "block" });
    const before = (await upstreamLog()).length;
    await newChat(page);
    const convo = await send(page, "Am I blocked?");
    await expect(answer(page, /I can't answer this right now: your monthly budget is used up/)).toBeVisible();
    expect((await upstreamLog()).length).toBe(before);
    // LibreChat's title request is blocked too, but its warning must not become the chat's name.
    await expect(page.locator("nav")).not.toContainText("can't answer");
    const [blocked] = await chatEvents(convo);
    expect(blocked).toMatchObject({ status: "blocked", cost_usd: "0" });

    // Downgrade: even a hand-picked expensive model is replaced by a cheap one.
    await adminApi("PUT", `/admin/api/budgets/${userId}`, { email: MEMBER, monthlyUsd: 0, mode: "downgrade" });
    await newChat(page);
    await selectModel(page, "claude-opus-5-5");
    const convo2 = await send(page, "[hard] Expensive please");
    await expect(answer(page, "FAKE claude-haiku-5-5: [hard] Expensive please")).toBeVisible();
    const [down] = await chatEvents(convo2);
    expect(down).toMatchObject({ requested_model: "claude-opus-5-5", model: "claude-haiku-5-5", tier: "simple", status: "downgraded" });
  } finally {
    await adminApi("PUT", `/admin/api/budgets/${userId}`, { email: MEMBER, monthlyUsd: null, mode: null });
  }
});

test("the admin summary adds up the member's usage", async () => {
  const s = (await adminApi("GET", "/admin/api/summary")) as {
    family: { costUsd: number };
    users: { email: string | null; calls: number; costUsd: number }[];
  };
  const member = s.users.find((u) => u.email === MEMBER)!;
  const rows = (await usageEvents()).filter((e) => e.user_email === MEMBER);
  const cost = rows.reduce((sum, e) => sum + Number(e.cost_usd), 0);
  expect(member.calls).toBe(rows.length);
  expect(member.costUsd).toBeCloseTo(cost, 6);
  expect(s.family.costUsd).toBeGreaterThanOrEqual(member.costUsd);
});

test("the admin usage page shows the member's spend", async ({ browser }) => {
  const admin = await browser.newPage();
  try {
    await admin.goto(`${GATEWAY_URL}/admin`, { waitUntil: "load" });
    await admin.fill("#token", process.env.GATEWAY_ADMIN_TOKEN!);
    await admin.click("#go");
    const row = admin.locator("#users tr", { hasText: MEMBER });
    await expect(row).toBeVisible();
    await expect(admin.locator("#famCost")).toHaveText(/^\d+\.\d+ USD$/);
    await expect(admin.locator("#models")).toContainText("claude-haiku-5-5");
  } finally {
    await admin.close();
  }
});

test("an attached image reaches the model, and Auto does not send it to the smallest model", async () => {
  await newChat(page);
  await selectModel(page, "auto");
  const png = await page.screenshot({ clip: { x: 0, y: 0, width: 64, height: 64 } });
  await page.locator('input[type="file"]').first().setInputFiles({ name: "picture.png", mimeType: "image/png", buffer: png });
  // Wait until the upload has finished (the thumbnail appears in the composer).
  await expect(page.locator("form img").first()).toBeVisible();
  const question = "What is in this picture?";
  const convo = await send(page, question);
  await expect(answer(page, `FAKE claude-sonnet-5-5: ${question}`)).toBeVisible();
  const call = (await upstreamLog()).find((c) => c.user === question && c.kind === "chat")!;
  expect(call.images).toBe(1);
  const [ev] = await chatEvents(convo);
  expect(ev).toMatchObject({ model: "claude-sonnet-5-5", tier: "general", status: "ok" });
});

test("stopping an answer cancels the model call, and the used tokens are still logged", async () => {
  await newChat(page);
  const question = `[slow] ${"Tell me a long story. ".repeat(5)}`.trim();
  await page.locator("textarea:visible").first().fill(question);
  await page.getByTestId("send-button").click();
  await expect(page.getByTestId("stop-generation-button")).toBeVisible();
  await page.waitForTimeout(1_500);
  await page.getByTestId("stop-generation-button").click();
  await expect(page.getByTestId("send-button")).toBeVisible();
  const convo = page.url().split("/c/")[1].split(/[?#]/)[0];

  await expect.poll(async () => (await upstreamLog()).find((c) => c.user === question && c.kind === "chat")?.aborted).toBe(true);
  const [ev] = await chatEvents(convo);
  expect(ev).toMatchObject({ status: "stopped", model: "claude-haiku-5-5" });
  expect(Number(ev.output_tokens)).toBeGreaterThan(0);
  expect(Number(ev.cost_usd)).toBeGreaterThan(0);
});

test("no model call was cut off and every gateway call was attributed to a user", async () => {
  const calls = await upstreamLog();
  expect(calls.length).toBeGreaterThan(0);
  // The "Request was aborted" bug: the gateway must not drop calls while LibreChat is waiting.
  // Only the answer stopped on purpose above may be cut off.
  expect(calls.filter((c) => c.aborted && !c.user.startsWith("[slow]"))).toEqual([]);
  // Unknown routes would mean the SDK and the fake API disagree on the protocol.
  expect(calls.filter((c) => c.status === 404)).toEqual([]);
  for (const e of await usageEvents()) {
    expect(e.user_id, `event ${e.id}`).toMatch(/^[0-9a-f]{24}$/);
    expect(e.user_email, `event ${e.id}`).toContain("@");
  }
});
