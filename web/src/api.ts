import { TAB_STATUSES, type Tab, type TabKind, type TabStatus } from "./tabs.js";

export interface AppState {
  readonly bootId: string;
  readonly defaultFolder: string;
  readonly tabs: readonly Tab[];
}

const HTTP_PAYLOAD_TOO_LARGE = 413;
const MAX_ERROR_LENGTH = 150;
const TAB_KINDS: readonly string[] = ["claude", "resume", "shell"] satisfies TabKind[];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isTab(value: unknown): value is Tab {
  return (
    isRecord(value) &&
    typeof value["id"] === "string" &&
    typeof value["name"] === "string" &&
    typeof value["cwd"] === "string" &&
    TAB_KINDS.includes(value["kind"] as string) &&
    TAB_STATUSES.includes(value["status"] as TabStatus)
  );
}

export function parseState(value: unknown): AppState {
  if (
    !isRecord(value) ||
    typeof value["boot_id"] !== "string" ||
    typeof value["default_folder"] !== "string" ||
    !Array.isArray(value["tabs"]) ||
    !value["tabs"].every(isTab)
  ) {
    throw new Error("Unexpected reply from the app");
  }
  return {
    bootId: value["boot_id"],
    defaultFolder: value["default_folder"],
    tabs: value["tabs"],
  };
}

async function request(method: string, path: string, body?: FormData | object): Promise<unknown> {
  const headers: Record<string, string> = { "X-CTP": "1" };
  const init: RequestInit = { method, headers };
  if (body instanceof FormData) {
    init.body = body;
  } else if (body) {
    headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  // Relative on purpose: Home Assistant serves the page under a changing prefix.
  const response = await fetch(`api/${path}`, init);
  if (!response.ok) {
    if (response.status === HTTP_PAYLOAD_TOO_LARGE) {
      throw new Error("File is too large (15 MB limit)");
    }
    const detail = (await response.text()).slice(0, MAX_ERROR_LENGTH);
    throw new Error(detail || `Error ${response.status}`);
  }
  return response.json();
}

export async function fetchState(): Promise<AppState> {
  return parseState(await request("GET", "state"));
}

export async function createTab(kind: TabKind, cwd: string): Promise<string> {
  const created = await request("POST", "tabs", { kind, cwd });
  if (!isRecord(created) || typeof created["id"] !== "string") {
    throw new Error("Unexpected reply from the app");
  }
  return created["id"];
}

export async function renameTab(id: string, name: string): Promise<void> {
  await request("PATCH", `tabs/${id}`, { name });
}

export async function closeTab(id: string): Promise<void> {
  await request("DELETE", `tabs/${id}`);
}

export async function saveOrder(ids: readonly string[]): Promise<void> {
  await request("PUT", "order", { ids });
}

export async function pressKey(id: string, key: string): Promise<void> {
  await request("POST", `tabs/${id}/key`, { key });
}

export async function uploadFile(id: string, file: File): Promise<void> {
  const form = new FormData();
  form.append("file", file, file.name || "pasted.png");
  await request("POST", `tabs/${id}/upload`, form);
}
