import * as api from "./api.js";
import { byId, closestElement } from "./dom.js";
import {
  askForText,
  confirmAction,
  isDialogOpen,
  reportErrors,
  showConnectionLost,
  showToast,
} from "./feedback.js";
import { closeMenus, isMenuOpen, openMenu } from "./menus.js";
import * as preferences from "./preferences.js";
import { shortcutFor, type Shortcut } from "./shortcuts.js";
import { TabBar } from "./tab-bar.js";
import {
  isBusy,
  moveToPositionOf,
  neighbour,
  neighbourWrapping,
  windowTitle,
  type Tab,
  type TabKind,
} from "./tabs.js";
import { Terminals } from "./terminals.js";

const POLL_INTERVAL_MS = 2000;
const FAILURES_BEFORE_WARNING = 2;

const newTabButton = byId("new-tab", HTMLButtonElement);
const newTabMenu = byId("new-tab-menu", HTMLDivElement);
const tabMenu = byId("tab-menu", HTMLDivElement);
const emptyMessage = byId("empty", HTMLDivElement);
const fileInput = byId("file", HTMLInputElement);

let tabs: readonly Tab[] = [];
let activeId = preferences.loadActiveTabId();
let defaultFolder = "";
let bootId: string | null = null;
let menuTabId: string | null = null;
let fontSize = preferences.loadFontSize();
let latestRefresh = 0;

const terminals = new Terminals(
  { onKeyDown: handleKeyDown, onPointerDown: closeMenus, onFiles: uploadFiles },
  fontSize,
);
const tabBar = new TabBar({
  onSelect: selectTab,
  onRename: renameTab,
  onClose: closeTab,
  onMove: moveTab,
  onOpenMenu: openTabMenu,
  onEditEnd: () => {
    terminals.focus();
  },
});

function draw(): void {
  document.title = windowTitle(tabs);
  emptyMessage.hidden = bootId === null || tabs.length > 0;
  terminals.show(activeId);
  tabBar.update(tabs, activeId);
}

function replaceTabs(changed: readonly Tab[]): void {
  // Discards any poll reply that predates this change.
  latestRefresh += 1;
  tabs = changed;
  draw();
}

async function refresh(): Promise<void> {
  latestRefresh += 1;
  const thisRefresh = latestRefresh;
  const state = await api.fetchState();
  if (thisRefresh !== latestRefresh) return;

  const hasRestarted = bootId !== null && bootId !== state.bootId;
  if (hasRestarted) terminals.keepOnly(new Set());
  bootId = state.bootId;
  defaultFolder = state.defaultFolder;
  tabs = state.tabs;
  terminals.keepOnly(new Set(tabs.map((tab) => tab.id)));
  if (!tabs.some((tab) => tab.id === activeId)) activeId = tabs[0]?.id ?? null;
  draw();
}

function selectTab(id: string): void {
  activeId = id;
  preferences.saveActiveTabId(id);
  draw();
  terminals.focus();
}

function createTab(kind: TabKind, folder = ""): void {
  reportErrors(async () => {
    const id = await api.createTab(kind, folder);
    await refresh();
    selectTab(id);
  });
}

function createTabInFolder(): void {
  reportErrors(async () => {
    const folder = await askForText("Start Claude in which folder?", "Open", defaultFolder);
    if (folder) createTab("claude", folder);
    else terminals.focus();
  });
}

function renameTab(id: string, name: string): void {
  replaceTabs(tabs.map((tab) => (tab.id === id ? { ...tab, name } : tab)));
  reportErrors(() => api.renameTab(id, name));
}

function moveTab(movedId: string, targetId: string): void {
  replaceTabs(moveToPositionOf(tabs, movedId, targetId));
  reportErrors(() => api.saveOrder(tabs.map((tab) => tab.id)));
}

function closeTab(id: string): void {
  reportErrors(async () => {
    const tab = tabs.find((candidate) => candidate.id === id);
    if (!tab) return;
    if (
      isBusy(tab) &&
      !(await confirmAction(`${tab.name} is still busy. Close it?`, "Close tab"))
    ) {
      return;
    }
    const nextTab = neighbour(tabs, id, 1) ?? neighbour(tabs, id, -1);
    await api.closeTab(id);
    if (id === activeId) activeId = nextTab?.id ?? null;
    await refresh();
    terminals.focus();
  });
}

function uploadFiles(files: readonly File[]): void {
  if (files.length === 0) return;
  const tabId = activeId;
  if (tabId === null) {
    showToast("Open a tab first");
    return;
  }
  showToast("Uploading…");
  reportErrors(async () => {
    for (const file of files) await api.uploadFile(tabId, file);
    showToast(
      files.length === 1
        ? "Uploaded. The path is at your prompt."
        : `Uploaded ${files.length} files. Their paths are at your prompt.`,
    );
    terminals.focus();
  });
}

function changeFontSize(delta: number): void {
  fontSize = preferences.clampFontSize(fontSize + delta);
  preferences.saveFontSize(fontSize);
  terminals.setFontSize(fontSize);
  terminals.focus();
}

function openTabMenu(id: string, anchor: Element): void {
  menuTabId = id;
  const setEnabled = (action: string, isEnabled: boolean): void => {
    const button = tabMenu.querySelector<HTMLButtonElement>(`[data-action="${action}"]`);
    if (button) button.disabled = !isEnabled;
  };
  setEnabled("move-left", neighbour(tabs, id, -1) !== undefined);
  setEnabled("move-right", neighbour(tabs, id, 1) !== undefined);
  openMenu(tabMenu, anchor);
}

function runTabMenuAction(id: string, action: string | undefined): void {
  switch (action) {
    case "rename":
      tabBar.startRename(id);
      break;
    case "move-left":
    case "move-right": {
      const target = neighbour(tabs, id, action === "move-left" ? -1 : 1);
      if (target) moveTab(id, target.id);
      terminals.focus();
      break;
    }
    case "close":
      closeTab(id);
      break;
    default:
      break;
  }
}

function runShortcut(shortcut: Shortcut): void {
  if (shortcut.action === "new-tab") {
    createTab("claude");
    return;
  }
  const target =
    shortcut.action === "select"
      ? tabs[shortcut.position]
      : neighbourWrapping(tabs, activeId, shortcut.step);
  if (target) selectTab(target.id);
}

function handleKeyDown(event: KeyboardEvent): void {
  if (isDialogOpen()) return;
  if (event.key === "Escape" && isMenuOpen()) {
    event.preventDefault();
    event.stopImmediatePropagation();
    closeMenus();
    terminals.focus();
    return;
  }
  const shortcut = shortcutFor(event);
  if (!shortcut) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  closeMenus();
  runShortcut(shortcut);
}

newTabButton.addEventListener("click", (event) => {
  event.stopPropagation();
  if (newTabMenu.hidden) openMenu(newTabMenu, newTabButton);
  else closeMenus();
});
newTabMenu.addEventListener("click", (event) => {
  const action = closestElement(event, "button")?.dataset["action"];
  closeMenus();
  if (action === "folder") createTabInFolder();
  else if (action === "claude" || action === "resume" || action === "shell") createTab(action);
});
tabMenu.addEventListener("click", (event) => {
  const action = closestElement(event, "button")?.dataset["action"];
  closeMenus();
  if (menuTabId !== null) runTabMenuAction(menuTabId, action);
});
byId("upload", HTMLButtonElement).addEventListener("click", () => {
  fileInput.click();
});
fileInput.addEventListener("change", () => {
  uploadFiles([...(fileInput.files ?? [])]);
  fileInput.value = "";
});
byId("smaller", HTMLButtonElement).addEventListener("click", () => {
  changeFontSize(-1);
});
byId("larger", HTMLButtonElement).addEventListener("click", () => {
  changeFontSize(1);
});
const keyBar = byId("key-bar", HTMLDivElement);
keyBar.addEventListener("mousedown", (event) => {
  // Keeps focus in the terminal, so the phone keyboard stays open.
  event.preventDefault();
});
keyBar.addEventListener("click", (event) => {
  const key = closestElement(event, "button")?.dataset["key"];
  const tabId = activeId;
  if (key === undefined || tabId === null) return;
  reportErrors(() => api.pressKey(tabId, key));
});
document.addEventListener("keydown", handleKeyDown, true);
document.addEventListener("click", (event) => {
  if (!closestElement(event, ".menu")) closeMenus();
});
document.addEventListener("dragover", (event) => {
  if (!tabBar.isDragging) event.preventDefault();
});
document.addEventListener("drop", (event) => {
  if (tabBar.isDragging) return;
  event.preventDefault();
  uploadFiles([...(event.dataTransfer?.files ?? [])]);
});

let consecutiveFailures = 0;

async function poll(): Promise<void> {
  if (!document.hidden) {
    try {
      await refresh();
      consecutiveFailures = 0;
    } catch {
      consecutiveFailures += 1;
    }
    showConnectionLost(consecutiveFailures >= FAILURES_BEFORE_WARNING);
  }
  window.setTimeout(() => void poll(), POLL_INTERVAL_MS);
}

void poll();
