import { compose } from "./docker.js";
import { expect, runInApp, test } from "./fixtures.js";

test.beforeEach(({ browserName }) => {
  // eslint-disable-next-line playwright/no-skipped-test -- these tests do not depend on the browser
  test.skip(
    browserName !== "chromium" || test.info().project.name !== "chromium",
    "Independent of the browser",
  );
});

test("only Home Assistant can reach the terminal", ({ terminal }) => {
  const neighbour = `app-${(Number(terminal.app.at(-1)) + 1) % 4}`;
  const status = runInApp(
    neighbour,
    `curl -s -o /dev/null -w '%{http_code}' http://${terminal.app}:7681/`,
  );
  expect(status).toBe("403");
});

test("internal routes and writes from other sites are refused", async ({ terminal, request }) => {
  const internal = await request.post(`${terminal.url}internal/wake/t00000000`);
  expect(internal.status()).toBe(404);
  const write = await request.post(`${terminal.url}api/tabs`, { data: { kind: "shell" } });
  expect(write.status()).toBe(403);
});

test("a manipulated tab address runs nothing", async ({ terminal, page }) => {
  const markerFile = "/tmp/injected";
  for (const query of [
    `arg=x;touch ${markerFile}`,
    `arg=$(touch ${markerFile})`,
    `arg=t00000000&arg=;touch ${markerFile}`,
    "arg=t00000000",
  ]) {
    await page.goto(`${terminal.url}term/?${query}`);
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const { term } = window as unknown as {
            term?: {
              buffer: { active: { getLine(n: number): { translateToString(): string } } };
            };
          };
          return term?.buffer.active.getLine(0).translateToString() ?? "";
        }),
      )
      .toMatch(/Unknown tab|This tab is closed/);
  }
  expect(runInApp(terminal.app, `ls ${markerFile} 2>&1 || true`)).toContain("No such file");
});

test("sends a phone notification only while the panel is closed", async ({ terminal, page }) => {
  await terminal.typeLine("ask");
  await expect(terminal.activeTab.locator(".dot")).toHaveClass("dot waiting");
  const before = await terminal.serviceCalls("notify/phone");
  await page.goto("about:blank");
  await expect
    .poll(
      async () => {
        runInApp(
          terminal.app,
          `echo '{"hook_event_name":"Notification"}' | CTP_TAB=$(tmux ls -F '#S' | head -1) /opt/scripts/tab-hook.sh`,
        );
        return (await terminal.serviceCalls("notify/phone")).length;
      },
      { timeout: 40_000, intervals: [2000] },
    )
    .toBeGreaterThan(before.length);
  const calls = await terminal.serviceCalls("notify/phone");
  expect(calls.at(-1)?.data["message"]).toBe("Claude 1 needs your input");
});

test("posts a sign-in link that Claude broke over several lines", async ({ terminal }) => {
  const url = `https://claude.ai/oauth/authorize?code=true&state=${"x".repeat(300)}END`;
  await terminal.createTab("Shell");
  await terminal.typeLine(`clear; echo '${url}' | fold -w 70 | sed 's/^/  /'; echo`);
  await expect
    .poll(
      async () =>
        (await terminal.serviceCalls("persistent_notification/create")).at(-1)?.data["message"],
    )
    .toContain(url);
  runInApp(terminal.app, "claude-login-url /tmp/link.txt");
  expect(runInApp(terminal.app, "cat /tmp/link.txt")).toBe(`${url}\n`);
  expect(runInApp(terminal.app, "stat -c %a /tmp/link.txt")).toBe("600\n");
});

test("the bundled commands work", ({ terminal }) => {
  const context = runInApp(terminal.app, "HOME=/data/home ha-context; cat /data/home/CLAUDE.md");
  expect(context).toContain("**Home Assistant**: 2026.12.3");
  expect(context).toContain("| light | 2 |");
  expect(context.match(/^##? .+/gm)).toEqual([
    "# Home Assistant Context",
    "## System",
    "## Entities",
    "## Installed Add-ons",
    "## Recent Errors",
    "## API Access",
    "# Supervisor API",
    "# Entity states",
    "# Call a service",
  ]);
  expect(runInApp(terminal.app, "persist-install list")).toContain("APK Packages");
  expect(runInApp(terminal.app, "HOME=/data/home claude-doctor 2>&1 || true")).toContain(
    "Claude CLI runs",
  );
});

test("the bundled Claude Code accepts the hooks file", ({ terminal }) => {
  const output = runInApp(
    terminal.app,
    "echo hi | HOME=/tmp/clean timeout 60 /usr/local/bin/claude --settings /opt/scripts/claude-hooks.json -p 2>&1 || true",
  );
  expect(output).toMatch(/log ?in/i);
  expect(output).not.toMatch(/settings|hook|invalid/i);
});

test("the log has no errors and never shows the MCP address", ({ terminal }) => {
  const log = compose("logs", "--no-color", terminal.app);
  expect(log).not.toMatch(/Traceback|syntax error|not found|\bERROR\b/);
  expect(log).not.toContain("ha-mcp.invalid");
});
