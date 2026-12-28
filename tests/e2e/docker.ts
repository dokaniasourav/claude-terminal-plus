import { execFileSync } from "node:child_process";
import path from "node:path";

const COMPOSE_FILE = path.join(import.meta.dirname, "docker-compose.yaml");

export function compose(...args: string[]): string {
  return execFileSync("docker", ["compose", "--file", COMPOSE_FILE, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

export function runInApp(app: string, script: string): string {
  return compose("exec", "-T", app, "bash", "-c", script);
}
