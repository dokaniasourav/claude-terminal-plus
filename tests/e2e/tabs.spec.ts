import { expect, test } from "./fixtures.js";

test("starts with one Claude tab that accepts typing without a click", async ({ terminal }) => {
  expect(await terminal.names()).toEqual(["Claude 1"]);
  await terminal.typeLine("hello");
  await terminal.expectText("REPLY hello");
  await terminal.expectText("--append-system-prompt be terse");
});

test("keeps the input of two tabs apart", async ({ terminal, page }) => {
  await terminal.createTab("Shell");
  await terminal.typeLine("echo sum-$((40 + 2))");
  await terminal.expectText("sum-42");
  await terminal.tab("Claude 1").getByRole("button", { name: "Claude 1, idle" }).click();
  await terminal.typeLine("first tab");
  await terminal.expectText("REPLY first tab");
  expect(await terminal.text()).not.toContain("sum-42");
  await page.reload();
  await expect(terminal.activeTab).toContainText("Claude 1");
});

test("resume asks Claude for an earlier conversation", async ({ terminal }) => {
  await terminal.createTab("Resume");
  await terminal.expectText(/ARGUMENTS .*--resume/);
});

test("double-click renames and shows markup as plain text", async ({ terminal, page }) => {
  await terminal.activeTab.locator(".tab-name").dblclick();
  await page.getByRole("textbox", { name: "Tab name" }).fill("<b>Logs</b>");
  await page.keyboard.press("Enter");
  await expect(terminal.tabs).toContainText(["<b>Logs</b>"]);
  await page.reload();
  await expect(terminal.tabs).toContainText(["<b>Logs</b>"]);
});

test("Escape cancels a rename and an empty name is ignored", async ({ terminal, page }) => {
  const input = page.getByRole("textbox", { name: "Tab name" });
  await terminal.chooseFromTabMenu("Claude 1", "Rename");
  await input.fill("Other");
  await page.keyboard.press("Escape");
  await expect(input).toBeHidden();
  await terminal.chooseFromTabMenu("Claude 1", "Rename");
  await input.fill("  ");
  await page.keyboard.press("Enter");
  await expect(terminal.tabs).toContainText(["Claude 1"]);
  await terminal.typeLine("focused again");
  await terminal.expectText("REPLY focused again");
});

test("polling does not interrupt a rename", async ({ terminal, page }) => {
  const input = page.getByRole("textbox", { name: "Tab name" });
  await terminal.chooseFromTabMenu("Claude 1", "Rename");
  await input.fill("Half");
  await page.waitForResponse(/api\/state/);
  await page.waitForResponse(/api\/state/);
  await expect(input).toHaveValue("Half");
  await expect(input).toBeFocused();
});

test("reorders by dragging and from the menu", async ({ terminal, page }) => {
  await terminal.createTab("Shell");
  await terminal.tab("Shell 1").dragTo(terminal.tab("Claude 1"));
  await expect.poll(async () => terminal.names()).toEqual(["Shell 1", "Claude 1"]);
  await page.reload();
  await expect.poll(async () => terminal.names()).toEqual(["Shell 1", "Claude 1"]);

  await terminal.chooseFromTabMenu("Shell 1", "Move right");
  await expect.poll(async () => terminal.names()).toEqual(["Claude 1", "Shell 1"]);
  await terminal.tab("Shell 1").click({ button: "right" });
  await expect(page.getByRole("button", { name: "Move right" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Move left" })).toBeEnabled();
});

test("opens Claude in a chosen folder", async ({ terminal, page }) => {
  const openDialog = async (): Promise<void> => {
    await terminal.openNewTabMenu();
    await page.getByRole("button", { name: "Claude in a folder" }).click();
    await expect(terminal.dialog.getByRole("textbox")).toHaveValue("/config");
  };
  await openDialog();
  await page.keyboard.press("Escape");
  await expect(terminal.dialog).toBeHidden();

  await openDialog();
  await terminal.dialog.getByRole("textbox").fill("/missing");
  await terminal.dialog.getByRole("button", { name: "Open" }).click();
  await expect(terminal.toast).toHaveText("That folder does not exist");
  await expect(terminal.tabs).toHaveCount(1);

  await openDialog();
  await terminal.dialog.getByRole("textbox").fill("/opt");
  await page.keyboard.press("Enter");
  await expect(terminal.tabs).toHaveCount(2);
  await expect(terminal.activeTab.locator(".tab-select")).toHaveAttribute("title", /\/opt/);
});

test("shows what Claude is doing", async ({ terminal, page }) => {
  const dot = terminal.activeTab.locator(".dot");
  await terminal.typeLine("work");
  await expect(dot).toHaveClass("dot working");
  await terminal.typeLine("ask");
  await expect(dot).toHaveClass("dot waiting");
  await expect(page).toHaveTitle("(1) Claude Terminal Plus");
  await terminal.typeLine("stop");
  await expect(dot).toHaveClass("dot done");
  await expect(page).toHaveTitle("Claude Terminal Plus");
});

test("asks before closing a busy tab", async ({ terminal, page }) => {
  await terminal.typeLine("work");
  await expect(terminal.activeTab.locator(".dot")).toHaveClass("dot working");
  const closeButton = page.getByRole("button", { name: "Close Claude 1" });
  await closeButton.click();
  await expect(terminal.dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await expect(terminal.dialog.getByRole("textbox")).toBeHidden();
  await terminal.dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(terminal.tabs).toHaveCount(1);
  await closeButton.click();
  await terminal.dialog.getByRole("button", { name: "Close tab" }).click();
  await expect(terminal.tabs).toHaveCount(0);
  await expect(page.getByText("No open tabs")).toBeVisible();
});

test("closing the open tab selects its neighbour", async ({ terminal, page }) => {
  await terminal.createTab("Shell");
  await terminal.createTab("Shell");
  await terminal.tab("Shell 1").locator(".tab-name").click();
  await page.getByRole("button", { name: "Close Shell 1" }).click();
  await expect(terminal.tabs).toHaveCount(2);
  await expect(terminal.activeTab).toContainText("Shell 2");
});

test("keeps the open tab in view and reports the tab limit", async ({ terminal, page }) => {
  await page.setViewportSize({ width: 600, height: 500 });
  for (let count = 1; count < 12; count += 1) await terminal.createTab("Shell");
  await expect(terminal.activeTab).toBeInViewport({ ratio: 0.9 });
  await expect(page.getByRole("button", { name: "Larger text" })).toBeInViewport({ ratio: 1 });
  await terminal.openNewTabMenu();
  await page.locator('#new-tab-menu [data-action="shell"]').click();
  await expect(terminal.toast).toHaveText("Limit of 12 tabs reached");
});

test("tells the user when the connection is lost and recovers", async ({ terminal, page }) => {
  const banner = page.getByRole("alert");
  await page.route("**/api/state", (route) => route.abort());
  await expect(banner).toHaveText("Connection lost. Reconnecting…");
  await page.unroute("**/api/state");
  await expect(banner).toBeHidden();
  await expect(terminal.tabs).toHaveCount(1);
});
