export const TAB_STATUSES = ["idle", "working", "waiting", "done", "sleeping"] as const;
export type TabStatus = (typeof TAB_STATUSES)[number];
export type TabKind = "claude" | "resume" | "shell";

export interface Tab {
  readonly id: string;
  readonly name: string;
  readonly kind: TabKind;
  readonly cwd: string;
  readonly status: TabStatus;
}

const APP_NAME = "Claude Terminal Plus";

const STATUS_LABELS: Record<TabStatus, string> = {
  idle: "idle",
  working: "working",
  waiting: "needs your input",
  done: "finished",
  sleeping: "sleeping, opens when selected",
};

export function statusLabel(status: TabStatus): string {
  return STATUS_LABELS[status];
}

export function windowTitle(tabs: readonly Tab[]): string {
  const waitingCount = tabs.filter((tab) => tab.status === "waiting").length;
  return waitingCount > 0 ? `(${waitingCount}) ${APP_NAME}` : APP_NAME;
}

export function isBusy(tab: Tab): boolean {
  return tab.status === "working" || tab.status === "waiting";
}

export function moveToPositionOf(tabs: readonly Tab[], movedId: string, targetId: string): Tab[] {
  const moved = tabs.find((tab) => tab.id === movedId);
  const targetIndex = tabs.findIndex((tab) => tab.id === targetId);
  if (!moved || targetIndex < 0) return [...tabs];
  const others = tabs.filter((tab) => tab.id !== movedId);
  others.splice(targetIndex, 0, moved);
  return others;
}

export function neighbour(tabs: readonly Tab[], id: string | null, step: 1 | -1): Tab | undefined {
  const index = tabs.findIndex((tab) => tab.id === id);
  return index < 0 ? undefined : tabs[index + step];
}

export function neighbourWrapping(
  tabs: readonly Tab[],
  id: string | null,
  step: 1 | -1,
): Tab | undefined {
  return neighbour(tabs, id, step) ?? tabs.at(step === 1 ? 0 : -1);
}
