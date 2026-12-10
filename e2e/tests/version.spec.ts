import { expect, test } from "@playwright/test";
import { GATEWAY_URL, login } from "./helpers";

// The running version, major.minor.build: the VERSION file plus ci's run number, baked into both
// images (e2e/run.sh and ci set APP_VERSION). Shown on the sign-in screen and in the account menu.
const VERSION = process.env.APP_VERSION ?? "";

test("the build was given a major.minor.build version", () => {
  expect(VERSION).toMatch(/^\d+\.\d+\.\d+$/);
});

test("the sign-in screen shows the version", async ({ page }) => {
  await page.goto("/login", { waitUntil: "load" });
  await expect(page.getByTestId("homeai-version")).toHaveText(`Home AI v${VERSION}`);
  await expect(page.getByTestId("homeai-version")).toBeVisible();
});

test("the account menu shows the version after sign-in", async ({ page }) => {
  await login(page);
  await page.getByTestId("nav-user").click();
  await expect(page.getByRole("menu").getByTestId("homeai-version")).toHaveText(`Home AI v${VERSION}`);
});

test("LibreChat and the gateway run the same version", async ({ request }) => {
  const app = await request.get("/api/homeai/version");
  expect(app.status()).toBe(200);
  expect(await app.json()).toEqual({ version: VERSION });

  const gw = await fetch(`${GATEWAY_URL}/healthz`);
  expect(await gw.json()).toEqual({ ok: true, version: VERSION });
});
