import { expect, test } from "./fixtures.js";

test("the key bar sends keys the phone keyboard lacks", async ({ terminal, page }) => {
  await terminal.createTab("Shell");
  await terminal.typeLine("echo before");
  await terminal.typeLine("cat");
  await page.getByRole("button", { name: "Ctrl C" }).tap();
  await terminal.expectText("^C");
  await page.getByRole("button", { name: "Up", exact: true }).tap();
  await page.getByRole("button", { name: "Up", exact: true }).tap();
  await page.getByRole("button", { name: "Enter", exact: true }).tap();
  await terminal.expectText(/before[\s\S]*echo before\s+before/);
});

test("tapping the open tab shows its menu", async ({ terminal, page }) => {
  await terminal.createTab("Shell");
  await terminal.tab("Claude 1").locator(".tab-name").tap();
  await expect(terminal.activeTab).toContainText("Claude 1");
  await expect(page.locator("#tab-menu")).toBeHidden();
  await terminal.activeTab.locator(".tab-name").tap();
  await page.getByRole("button", { name: "Move right" }).tap();
  await expect.poll(async () => terminal.names()).toEqual(["Shell 1", "Claude 1"]);
  await terminal.activeTab.locator(".tab-name").tap();
  await page.getByRole("button", { name: "Rename" }).tap();
  await page.getByRole("textbox", { name: "Tab name" }).fill("Phone");
  await page.keyboard.press("Enter");
  await expect.poll(async () => terminal.names()).toEqual(["Shell 1", "Phone"]);
});

test("everything fits the screen", async ({ terminal, page }) => {
  await terminal.openNewTabMenu();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  for (const name of ["New tab", "Upload", "Larger text"]) {
    await expect(page.getByRole("button", { name })).toBeInViewport({ ratio: 1 });
  }
  await expect(page.locator("#new-tab-menu")).toBeInViewport({ ratio: 1 });
  for (const key of await page.locator("#key-bar button").all()) {
    await expect(key).toBeInViewport({ ratio: 1 });
  }
});
