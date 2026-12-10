import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { login } from "./helpers";

// Signing in does not outlive the browser, nor 10 minutes without activity:
// - the sign-in cookies are session cookies, so a closed browser forgets them;
// - the page signs out once nobody clicked, typed, scrolled or moved the mouse for 10 minutes
//   (IdleLogout.tsx), also when it opens on an old session the browser brought back on start.
// The idle time is simulated with Playwright's fake clock instead of really waiting.
test.describe.configure({ mode: "serial" });

const LAST_ACTIVITY_KEY = "homeai:lastActivity";
const AUTH_COOKIES = ["refreshToken", "token_provider", "session_hint"];

const onLoginPage = (page: Page) => expect(page).toHaveURL(/\/login/, { timeout: 30_000 });
const signedIn = (page: Page) => expect(page.getByTestId("model-selector-button")).toBeVisible();

/** A new browser window with the given saved state (cookies and localStorage). */
async function reopen(browser: Browser, state: Awaited<ReturnType<BrowserContext["storageState"]>>) {
  const context = await browser.newContext({ storageState: state });
  return { context, page: await context.newPage() };
}

test("the sign-in cookies end with the browser", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await login(page);

  const cookies = await context.cookies();
  for (const name of AUTH_COOKIES) {
    const cookie = cookies.find((c) => c.name === name);
    expect(cookie, `${name} cookie`).toBeDefined();
    // -1: no expiry date, so the browser drops it when it closes.
    expect(cookie!.expires, `${name} has no expiry date`).toBe(-1);
  }

  // Closing the browser: everything but the session cookies survives.
  const state = await context.storageState();
  await context.close();
  const closed = await reopen(browser, { ...state, cookies: state.cookies.filter((c) => c.expires !== -1) });
  await closed.page.goto("/c/new");
  await onLoginPage(closed.page);
  await closed.context.close();
});

test("a browser that restores its last session signs in only if it was used in the last 10 minutes", async ({
  browser,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await login(page);
  const state = await context.storageState();
  await context.close();

  const withLastActivity = (minutesAgo: number) => ({
    ...state,
    origins: state.origins.map((o) => ({
      ...o,
      localStorage: [
        ...o.localStorage.filter((e) => e.name !== LAST_ACTIVITY_KEY),
        { name: LAST_ACTIVITY_KEY, value: String(Date.now() - minutesAgo * 60_000) },
      ],
    })),
  });

  // Used 2 minutes ago: the restored cookies carry on.
  const recent = await reopen(browser, withLastActivity(2));
  await recent.page.goto("/c/new");
  await signedIn(recent.page);
  await expect(recent.page).toHaveURL(/\/c\//);
  const freshState = await recent.context.storageState();
  await recent.context.close();

  // Last used 11 minutes ago: straight to the sign-in page, and the session is gone on the server too.
  const stale = await reopen(browser, {
    ...withLastActivity(11),
    cookies: freshState.cookies,
  });
  await stale.page.goto("/c/new");
  await onLoginPage(stale.page);
  await expect
    .poll(async () => (await stale.context.cookies()).some((c) => c.name === "refreshToken" && c.value))
    .toBe(false);
  await stale.context.close();
});

test("10 minutes without activity signs out; activity keeps the session", async ({ browser }) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.clock.install();
  await login(page);

  // 9 minutes idle, then the mouse moves, then another 9 minutes: still signed in.
  await page.clock.fastForward("09:00");
  await page.mouse.move(300, 300);
  await page.mouse.move(420, 360);
  await page.clock.fastForward("09:00");
  await page.clock.runFor(15_000);
  await expect(page).toHaveURL(/\/c\//);
  await signedIn(page);

  // Then 10 more minutes without anything: signed out.
  await page.clock.fastForward("10:30");
  await page.clock.runFor(15_000);
  await onLoginPage(page);
  await page.reload();
  await onLoginPage(page);

  // Signing in again works, and the new session is not thrown out by the old idle time.
  await login(page);
  await page.clock.runFor(30_000);
  await expect(page).toHaveURL(/\/c\//);
  await signedIn(page);
  await context.close();
});

test("open tabs share the idle time: working in one keeps the other signed in, then both sign out", async ({
  browser,
}) => {
  const context = await browser.newContext();
  await context.clock.install();
  const first = await context.newPage();
  await login(first);
  const second = await context.newPage();
  await second.goto("/c/new");
  await signedIn(second);

  // Only the first tab is used; the second one sits untouched for 18 minutes.
  await context.clock.fastForward("09:00");
  await first.bringToFront();
  await first.mouse.move(300, 300);
  await first.mouse.move(420, 360);
  await context.clock.fastForward("09:00");
  await context.clock.runFor(15_000);
  await expect(second).toHaveURL(/\/c\//);
  await signedIn(second);
  await expect(first).toHaveURL(/\/c\//);

  // Nobody does anything for 10 minutes: both tabs sign out.
  await context.clock.fastForward("10:30");
  await context.clock.runFor(15_000);
  await onLoginPage(first);
  await onLoginPage(second);
  await context.close();
});
