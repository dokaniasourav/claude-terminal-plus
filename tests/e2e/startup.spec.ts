import { stripVTControlCharacters } from "node:util";
import { expect, test } from "@playwright/test";
import { compose, runInApp } from "./docker.js";

const DOWNLOAD_TIMEOUT = 240_000;
const EXPECTED_LINES = [
  /^\[[\d:]+\] INFO: /,
  /^s6-rc: info: /,
  /^\/package\/admin\/s6-overlay\/libexec\/preinit: info: /,
  /^s6-rc-compile: warning: source \/etc\/s6-overlay\/s6-rc\.d is empty$/,
  /^\[[\d/ :]+\] N: /,
  /^Added stdio MCP server home-assistant /,
  /^Removed MCP server home-assistant from user config$/,
  /^=+ Running on http:\/\/127\.0\.0\.1:7683 =+$/,
  /^\(Press CTRL\+C to quit\)$/,
  /^File modified: \/data\/home\/\.claude\.json$/,
  /^$/,
];

function startupLog(app: string): string {
  return stripVTControlCharacters(compose("logs", "--no-color", "--no-log-prefix", app));
}

function unexpectedLines(app: string): string[] {
  return startupLog(app)
    .split(/\r?\n/)
    .filter((line) => !EXPECTED_LINES.some((expected) => expected.test(line)));
}

async function waitForLog(app: string, expected: string): Promise<void> {
  await expect.poll(() => startupLog(app), { timeout: DOWNLOAD_TIMEOUT }).toContain(expected);
}

function terminalStatus(app: string): string {
  const tabManagerIsUp = "curl -sf -o /dev/null localhost:7683/api/state";
  const statusThroughProxy = "curl -s -o /dev/null -w '%{http_code}' localhost:7681/api/state";
  return runInApp(app, `if ${tabManagerIsUp}; then ${statusThroughProxy}; fi`);
}

test.describe.configure({ mode: "parallel", timeout: 2 * DOWNLOAD_TIMEOUT });

test("default options install Claude Code, then check for updates, without a warning", async () => {
  const app = "startup-defaults";
  await waitForLog(app, "Persistent Claude Code installed");
  await expect.poll(() => terminalStatus(app)).toBe("200");
  expect(runInApp(app, "HOME=/data/home /data/home/.local/bin/claude --version")).toContain(
    "Claude Code",
  );

  compose("restart", app);
  await waitForLog(app, "Persistent Claude Code found; checking for updates");
  await expect.poll(() => terminalStatus(app)).toBe("200");
  expect(unexpectedLines(app)).toEqual([]);
});

test("the terminal works when Claude Code cannot be downloaded", async () => {
  const app = "startup-offline";
  await waitForLog(app, "Native Claude Code install unavailable");
  await expect.poll(() => terminalStatus(app)).toBe("200");
  expect(runInApp(app, "claude --version")).toContain("Claude Code");
});

test("extra packages are installed", async () => {
  const app = "startup-packages";
  await waitForLog(app, "Listening on port");
  await expect.poll(() => terminalStatus(app)).toBe("200");
  expect(runInApp(app, "apk info --installed figlet samurai")).toBe("figlet\nsamurai\n");
  expect(runInApp(app, "pip3 show semantic-version 2>/dev/null")).toContain("semantic-version");
});

test("the terminal works when an extra package does not exist", async () => {
  const app = "startup-bad-package";
  await waitForLog(app, "Some APK packages failed to install");
  await expect.poll(() => terminalStatus(app)).toBe("200");
});
