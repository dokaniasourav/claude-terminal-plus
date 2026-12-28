import { execFileSync } from "node:child_process";

const run = (...command) => execFileSync("uv", ["run", ...command], { encoding: "utf8" });
const files = run("shfmt", "-f", "claude_terminal_plus", "tests").trim().split(/\r?\n/);

try {
  run("shfmt", "-d", ...files);
  run("shellcheck", "-x", "-P", "claude_terminal_plus", ...files);
} catch (error) {
  console.error(error.stdout || error.message);
  process.exitCode = 1;
}
