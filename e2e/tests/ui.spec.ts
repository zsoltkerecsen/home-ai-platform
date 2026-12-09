import { expect, test, type Page } from "@playwright/test";
import {
  adminApi,
  answer,
  chatEvents,
  GATEWAY_URL,
  login,
  MEMBER,
  newChat,
  PASSWORD,
  selectModel,
  send,
  upstreamLog,
  usageEvents,
} from "./helpers";

// Home AI's own changes to LibreChat (librechat/Dockerfile): the model picker under the message
// box, the budget in the top bar, the thinking and the model + tokens under every answer, and
// family invites. Each check compares what the page shows with what the gateway logged.
test.describe.configure({ mode: "serial" });

let page: Page;

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage();
  await login(page);
});

test.afterAll(async () => {
  await page?.close();
});

/** The member's budget as the gateway reports it to LibreChat. */
async function gatewayBudget(userId: string) {
  const r = await fetch(`${GATEWAY_URL}/v1/me/budget`, {
    headers: { authorization: `Bearer ${process.env.GATEWAY_API_KEY}`, "x-user-id": userId },
  });
  expect(r.status).toBe(200);
  return (await r.json()) as { remainingUsd: number | null; state: string };
}

const memberId = async () => (await usageEvents()).find((e) => e.user_email === MEMBER)?.user_id;

/** The line under the newest answer. */
const lastAnswerInfo = (p: Page) => p.getByTestId("homeai-answer-info").last();

test("the model picker sits in the message box, and the top bar shows the budget instead", async () => {
  await newChat(page);
  const picker = page.getByTestId("model-selector-button");
  await expect(picker).toHaveCount(1);
  // Inside the composer form, on the right side of its bottom row, next to the send button.
  await expect(page.locator("form").getByTestId("model-selector-button")).toBeVisible();
  const box = (await page.locator("form").boundingBox())!;
  const at = (await picker.boundingBox())!;
  expect(at.x).toBeGreaterThan(box.x + box.width / 2);
  expect(at.y).toBeGreaterThan(box.y + box.height / 2);

  await expect(page.getByTestId("homeai-budget")).toBeVisible();
  await expect(page.getByTestId("homeai-budget")).toHaveText(/left this month|No monthly limit|Budget used up/);
});

test("an Auto answer shows the thinking, the model Auto picked and the tokens the gateway logged", async () => {
  await newChat(page);
  await selectModel(page, "auto");
  const question = "Explain rainbows";
  const convo = await send(page, question);
  await expect(answer(page, `FAKE claude-haiku-5-5: ${question}`)).toBeVisible();
  // The thinking is shown expanded, without a click.
  await expect(page.getByText("Fake thinking of claude-haiku-5-5.").first()).toBeVisible();

  const [ev] = await chatEvents(convo);
  const input = Number(ev.input_tokens) + Number(ev.cache_read_tokens) + Number(ev.cache_write_tokens);
  const info = lastAnswerInfo(page);
  await expect(info).toContainText("Claude Haiku 5.5");
  await expect(info).toContainText("picked by Auto");
  await expect(info).toContainText(`${input.toLocaleString("en-US")} in`);
  await expect(info).toContainText(`${Number(ev.output_tokens).toLocaleString("en-US")} out tokens`);
  // The gateway logged the answer under LibreChat's id of that answer message.
  expect(ev.message_id).toMatch(/^[0-9a-f-]{36}$/);
  await expect(info).toHaveAttribute("data-model", "claude-haiku-5-5");

  // The picker still says Auto, and now also which model answered.
  await expect(page.getByTestId("model-selector-button")).toContainText("Auto");
  await expect(page.getByTestId("model-selector-actual")).toHaveText(/Claude Haiku 5\.5/);

  // With the message box at the bottom of a chat, the menu opens upwards and lists the models.
  const picker = page.getByTestId("model-selector-button");
  await picker.click();
  const auto = page.getByRole("option").filter({ hasText: "Picks the cheapest model" });
  await expect(auto).toBeVisible();
  expect((await auto.boundingBox())!.y).toBeLessThan((await picker.boundingBox())!.y);
  await page.keyboard.press("Escape");
});

test("Auto's pick follows the task, answer by answer", async () => {
  const question = "[hard] Prove Fermat's little theorem";
  await send(page, question);
  await expect(answer(page, `FAKE claude-opus-5-5: ${question}`)).toBeVisible();
  await expect(lastAnswerInfo(page)).toContainText("Claude Opus 5.5");
  await expect(page.getByTestId("model-selector-actual")).toHaveText(/Claude Opus 5\.5/);
  // The earlier answer keeps its own line.
  await expect(page.getByTestId("homeai-answer-info").first()).toContainText("Claude Haiku 5.5");
});

test("a hand-picked Gemini model shows its thinking too, without tags in the answer", async () => {
  await newChat(page);
  await selectModel(page, "gemini-3.8-flash");
  const question = "Hello Gemini, think first";
  await send(page, question);
  await expect(answer(page, `FAKE gemini-3.8-flash: ${question}`)).toBeVisible();
  await expect(page.getByText("Fake thinking of gemini-3.8-flash.").first()).toBeVisible();
  await expect(page.locator("main")).not.toContainText("<thought>");
  const info = lastAnswerInfo(page);
  await expect(info).toContainText("Gemini 3.8 Flash");
  await expect(info).not.toContainText("picked by Auto");
  const call = (await upstreamLog()).find((c) => c.user === question && c.kind === "chat") as { thoughts?: boolean };
  expect(call.thoughts).toBe(true);
});

test("the top bar shows what is left of the budget, and when it is used up", async () => {
  const userId = (await memberId())!;
  const before = await gatewayBudget(userId);
  expect(before.remainingUsd).not.toBeNull();
  await page.reload();
  await expect(page.getByTestId("homeai-budget")).toHaveText(`$${before.remainingUsd!.toFixed(2)} left this month`);
  try {
    await adminApi("PUT", `/admin/api/budgets/${userId}`, { email: MEMBER, monthlyUsd: 0, mode: "downgrade" });
    await page.reload();
    await expect(page.getByTestId("homeai-budget")).toHaveText("Budget used up · cheaper models only");
    await adminApi("PUT", `/admin/api/budgets/${userId}`, { email: MEMBER, monthlyUsd: 0, mode: "block" });
    await page.reload();
    await expect(page.getByTestId("homeai-budget")).toHaveText("Budget used up");
  } finally {
    await adminApi("PUT", `/admin/api/budgets/${userId}`, { email: MEMBER, monthlyUsd: null, mode: null });
  }
});

test("the budget goes down after an answer, without reloading the page", async () => {
  await page.reload();
  const budget = page.getByTestId("homeai-budget");
  await expect(budget).toHaveText(/left this month/);
  // Opus is the most expensive model, so the drop shows in cents.
  await newChat(page);
  await selectModel(page, "claude-opus-5-5");
  const before = await budget.textContent();
  await send(page, "Spend a little");
  await expect(answer(page, "FAKE claude-opus-5-5: Spend a little")).toBeVisible();
  await expect(budget).not.toHaveText(before!);
  const after = await gatewayBudget((await memberId())!);
  await expect(budget).toHaveText(`$${after.remainingUsd!.toFixed(2)} left this month`);
});

test("only the admin can invite, and the invite link registers a new member", async ({ browser }) => {
  // A member has no invite item.
  await page.getByTestId("nav-user").click();
  await expect(page.getByTestId("nav-settings")).toBeVisible();
  await expect(page.getByTestId("nav-invite")).toHaveCount(0);
  await page.keyboard.press("Escape");

  const admin = await browser.newPage();
  const invited = `invited-${Date.now()}@e2e.test`;
  let link = "";
  try {
    await login(admin, "admin@e2e.test");
    await admin.getByTestId("nav-user").click();
    await admin.getByTestId("nav-invite").click();
    // An existing member cannot be invited again.
    await admin.fill("#homeai-invite-email", MEMBER);
    await admin.getByRole("button", { name: "Create invite link" }).click();
    await expect(admin.getByRole("alert")).toContainText("already has an account");
    await admin.fill("#homeai-invite-email", invited);
    await admin.getByRole("button", { name: "Create invite link" }).click();
    link = await admin.getByTestId("homeai-invite-link").inputValue();
    // Built from the address the admin is using, whatever DOMAIN_CLIENT says.
    expect(link).toMatch(new RegExp(`^${new URL(admin.url()).origin}/register\\?token=.+`));
  } finally {
    await admin.close();
  }

  const ctx = await browser.newContext({ locale: "en-US" });
  const newcomer = await ctx.newPage();
  try {
    await newcomer.goto(link);
    await newcomer.getByTestId("name").fill("Invited Member");
    await newcomer.getByTestId("username").fill(`invited${Date.now()}`);
    await newcomer.getByTestId("email").fill(invited);
    await newcomer.getByTestId("password").fill(PASSWORD);
    await newcomer.getByTestId("confirm_password").fill(PASSWORD);
    await newcomer.locator('button[type="submit"]').click();
    await expect(newcomer.getByText(/registration successful|redirect/i).first()).toBeVisible();
    await login(newcomer, invited);
    await expect(newcomer.getByTestId("homeai-budget")).toBeVisible();
  } finally {
    await ctx.close();
  }
});
