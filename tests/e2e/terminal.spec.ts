import { compose } from "./docker.js";
import { expect, test } from "./fixtures.js";

test("text size changes the terminal and is remembered", async ({ terminal, page }) => {
  const initialColumns = await terminal.columns();
  await page.getByRole("button", { name: "Larger text" }).click();
  await page.getByRole("button", { name: "Larger text" }).click();
  await expect.poll(async () => terminal.fontSize()).toBe(16);
  await expect.poll(async () => terminal.columns()).toBeLessThan(initialColumns);
  const largerColumns = await terminal.columns();
  await page.reload();
  await terminal.waitForTerminal();
  await expect.poll(async () => terminal.fontSize()).toBe(16);
  await expect.poll(async () => terminal.columns()).toBe(largerColumns);
  await page.getByRole("button", { name: "Smaller text" }).click();
  await page.getByRole("button", { name: "Smaller text" }).click();
  await expect.poll(async () => terminal.columns()).toBe(initialColumns);
  const frame = await terminal.frame();
  expect(new URL(frame.url()).searchParams.get("fontSize")).toBe("14");
});

test("the terminal follows the window size", async ({ terminal, page }) => {
  const initialColumns = await terminal.columns();
  await page.setViewportSize({ width: 700, height: 500 });
  await expect.poll(async () => terminal.columns()).toBeLessThan(initialColumns);
});

test("when Claude exits the tab offers a restart, a shell and closing", async ({
  terminal,
  page,
}) => {
  const sessionId = /SESSION (\S+)/.exec(await terminal.text())?.[1] ?? "none";
  await terminal.typeLine("quit");
  await terminal.expectText("Claude exited.");
  await page.keyboard.press("c");
  await terminal.expectText(`--resume ${sessionId}`);
  await terminal.typeLine("quit");
  await terminal.expectText("Claude exited.");
  await page.keyboard.press("s");
  await terminal.expectText("Claude Terminal Plus");
  await terminal.typeLine("exit");
  await terminal.expectText("Shell exited.");
  await page.keyboard.press("x");
  await expect(terminal.tabs).toHaveCount(0);
});

test("text copied by a program reaches the clipboard", async ({
  terminal,
  page,
  context,
  browserName,
}) => {
  // eslint-disable-next-line playwright/no-skipped-test -- only Chromium lets tests read the clipboard
  test.skip(browserName !== "chromium", "Only Chromium lets tests read the clipboard");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await terminal.createTab("Shell");
  await terminal.typeLine(String.raw`printf '\033]52;c;%s\007' "$(printf 'copied ✓' | base64)"`);
  const frame = await terminal.frame();
  await expect(frame.getByText("Copied to clipboard")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("copied ✓");
});

test("after an app restart the open page reconnects to the same conversation", async ({
  terminal,
}) => {
  test.slow();
  await terminal.createTab("Shell");
  await terminal.tab("Claude 1").locator(".tab-name").click();
  await terminal.waitForTerminal();
  const sessionId = /SESSION (\S+)/.exec(await terminal.text())?.[1] ?? "none";

  compose("restart", terminal.app);

  await expect
    .poll(async () => terminal.text().catch(() => ""), { timeout: 60_000 })
    .toContain(`--resume ${sessionId}`);
  await expect(terminal.tab("Shell 1").locator(".dot")).toHaveClass("dot sleeping");
  await terminal.tab("Claude 1").locator(".tab-name").click();
  await terminal.typeLine("back again");
  await terminal.expectText("REPLY back again");
});
