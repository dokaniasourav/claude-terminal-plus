import { expect, test } from "./fixtures.js";

test("shortcuts work from inside the terminal", async ({ terminal, page }) => {
  await page.keyboard.press("Alt+Shift+KeyN");
  await expect(terminal.activeTab).toContainText("Claude 2");
  await page.keyboard.press("Alt+Digit1");
  await expect(terminal.activeTab).toContainText("Claude 1");
  await page.keyboard.press("Alt+Shift+ArrowLeft");
  await expect(terminal.activeTab).toContainText("Claude 2");
  await page.keyboard.press("Alt+Shift+ArrowRight");
  await expect(terminal.activeTab).toContainText("Claude 1");
  await page.keyboard.press("Alt+Digit9");
  await expect(terminal.activeTab).toContainText("Claude 1");
});

test("the new tab menu works with the keyboard alone", async ({ terminal, page }) => {
  const menu = page.locator("#new-tab-menu");
  await page.getByRole("button", { name: "New tab" }).focus();
  await page.keyboard.press("Enter");
  await expect(menu.getByRole("button").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await terminal.typeLine("still focused");
  await terminal.expectText("REPLY still focused");
});

test("clicking the terminal closes an open menu", async ({ terminal, page }) => {
  await terminal.openNewTabMenu();
  await page.locator("#terminals").click({ position: { x: 600, y: 500 } });
  await expect(page.locator("#new-tab-menu")).toBeHidden();
});

test("Shift+Enter starts a new line instead of sending", async ({ terminal, page }) => {
  await terminal.createTab("Shell");
  await page.keyboard.type("echo one");
  await page.keyboard.press("Shift+Enter");
  await terminal.typeLine("two");
  await terminal.expectText(/^onetwo$/m);
});
