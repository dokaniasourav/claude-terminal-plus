import { expect, test } from "./fixtures.js";

const TEXT_FILE = { name: "my notes.txt", mimeType: "text/plain", buffer: Buffer.from("content") };

test("uploads several files and types their paths", async ({ terminal, page }) => {
  await terminal.createTab("Shell");
  await page.keyboard.type("cat ");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Upload" }).click();
  await (await chooser).setFiles([TEXT_FILE, { ...TEXT_FILE, name: "second.txt" }]);
  await expect(terminal.toast).toHaveText("Uploaded 2 files. Their paths are at your prompt.");
  await page.keyboard.press("Enter");
  await terminal.expectText("contentcontent");
});

test("rejects a file over the limit", async ({ terminal, page }) => {
  const buffer = Buffer.alloc(15 * 1024 * 1024 + 1);
  await page.locator("#file").setInputFiles({ ...TEXT_FILE, buffer });
  await expect(terminal.toast).toHaveText("File is too large (15 MB limit)");
});

for (const eventName of ["paste", "drop"] as const) {
  test(`${eventName} on the terminal uploads an image`, async ({ terminal, page }) => {
    const frame = await terminal.frame();
    await frame.locator(".xterm-helper-textarea").evaluate((target, name) => {
      const files = new DataTransfer();
      files.items.add(new File(["x"], "picture.png", { type: "image/png" }));
      const event = new Event(name, { bubbles: true, cancelable: true });
      // Firefox ignores files passed to the ClipboardEvent constructor.
      const property = name === "paste" ? "clipboardData" : "dataTransfer";
      Object.defineProperty(event, property, { value: files });
      target.dispatchEvent(event);
    }, eventName);
    await expect(terminal.toast).toHaveText("Uploaded. The path is at your prompt.");
    await page.keyboard.press("Enter");
    await expect
      .poll(async () => (await terminal.text()).replaceAll("\n", ""))
      .toMatch(/REPLY \/data\/uploads\/\S+picture\.png/);
  });
}
