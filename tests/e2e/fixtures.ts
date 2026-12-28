import { test as base, expect, type Frame, type Locator, type Page } from "@playwright/test";
import { runInApp } from "./docker.js";

const HOST = "http://127.0.0.1:18099";

interface ServiceCall {
  readonly service: string;
  readonly data: Record<string, string>;
}

interface TerminalWindow {
  readonly term?: {
    readonly cols: number;
    readonly options: { readonly fontSize: number };
    readonly buffer: {
      readonly active: {
        readonly length: number;
        getLine(index: number): { translateToString(trimRight: boolean): string } | undefined;
      };
    };
  };
}

export class TerminalPage {
  readonly tabs: Locator;
  readonly activeTab: Locator;
  readonly dialog: Locator;
  readonly toast: Locator;

  constructor(
    readonly page: Page,
    readonly app: string,
  ) {
    this.tabs = page.locator(".tab");
    this.activeTab = page.locator(".tab.active");
    this.dialog = page.getByRole("dialog");
    this.toast = page.locator("#toast");
  }

  get url(): string {
    return `${HOST}/api/hassio_ingress/${this.app}/`;
  }

  async open(): Promise<void> {
    await this.page.goto(this.url);
    await expect(this.activeTab).toBeVisible();
    await this.waitForTerminal();
  }

  tab(name: string): Locator {
    return this.tabs.filter({ hasText: name });
  }

  async names(): Promise<string[]> {
    return this.page.locator(".tab-name").allTextContents();
  }

  async frame(): Promise<Frame> {
    const handle = await this.page.locator("#terminals iframe.active").elementHandle();
    const frame = await handle.contentFrame();
    if (!frame) throw new Error("No open terminal");
    return frame;
  }

  async text(): Promise<string> {
    const frame = await this.frame();
    return frame.evaluate(() => {
      const buffer = (window as TerminalWindow).term?.buffer.active;
      if (!buffer) return "";
      return Array.from({ length: buffer.length }, (_, index) =>
        buffer.getLine(index)?.translateToString(true),
      ).join("\n");
    });
  }

  async columns(): Promise<number> {
    const frame = await this.frame();
    return frame.evaluate(() => (window as TerminalWindow).term?.cols ?? 0);
  }

  async fontSize(): Promise<number | undefined> {
    const frame = await this.frame();
    return frame.evaluate(() => (window as TerminalWindow).term?.options.fontSize);
  }

  async waitForTerminal(): Promise<void> {
    await this.expectText(/ARGUMENTS|:\S*#/);
  }

  async expectText(expected: string | RegExp): Promise<void> {
    await expect.poll(async () => this.text().catch(() => "")).toMatch(expected);
  }

  async typeLine(line: string): Promise<void> {
    await this.page.keyboard.type(line);
    await this.page.keyboard.press("Enter");
  }

  async openNewTabMenu(): Promise<void> {
    await this.page.getByRole("button", { name: "New tab" }).click();
  }

  async createTab(menuItem: "Claude New" | "Resume" | "Shell"): Promise<void> {
    const count = await this.tabs.count();
    await this.openNewTabMenu();
    await this.page.locator("#new-tab-menu").getByRole("button", { name: menuItem }).click();
    await expect(this.tabs).toHaveCount(count + 1);
    await this.waitForTerminal();
  }

  async chooseFromTabMenu(tabName: string, action: string): Promise<void> {
    await this.tab(tabName).click({ button: "right" });
    await this.page.locator("#tab-menu").getByRole("button", { name: action }).click();
  }

  async serviceCalls(service: string): Promise<ServiceCall[]> {
    const response = await fetch(`${HOST}/service-calls/${this.app}`);
    const calls = (await response.json()) as ServiceCall[];
    return calls.filter((call) => call.service === service);
  }
}

async function resetTabs(app: string): Promise<void> {
  const api = `${HOST}/api/hassio_ingress/${app}/api/`;
  const headers = { "X-CTP": "1", "Content-Type": "application/json" };
  await expect.poll(async () => (await fetch(`${api}state`)).status, { timeout: 60_000 }).toBe(200);
  const { tabs } = (await (await fetch(`${api}state`)).json()) as { tabs: { id: string }[] };
  for (const { id } of tabs) await fetch(`${api}tabs/${id}`, { method: "DELETE", headers });
  const body = JSON.stringify({ kind: "claude" });
  await fetch(`${api}tabs`, { method: "POST", headers, body });
}

export const test = base.extend<{ terminal: TerminalPage }>({
  terminal: async ({ page }, use, testInfo) => {
    const app = `app-${testInfo.parallelIndex}`;
    await resetTabs(app);
    const pageErrors: Error[] = [];
    page.on("pageerror", (error) => pageErrors.push(error));
    const terminal = new TerminalPage(page, app);
    await terminal.open();
    await use(terminal);
    expect(pageErrors).toEqual([]);
  },
});

export { expect, runInApp };
