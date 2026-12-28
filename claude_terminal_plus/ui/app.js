// Built from web/src/main.ts. Edit that file, then run: npm run build
"use strict";
(() => {
  // web/src/tabs.ts
  var TAB_STATUSES = ["idle", "working", "waiting", "done", "sleeping"];
  var APP_NAME = "Claude Terminal Plus";
  var STATUS_LABELS = {
    idle: "idle",
    working: "working",
    waiting: "needs your input",
    done: "finished",
    sleeping: "sleeping, opens when selected"
  };
  function statusLabel(status) {
    return STATUS_LABELS[status];
  }
  function windowTitle(tabs2) {
    const waitingCount = tabs2.filter((tab) => tab.status === "waiting").length;
    return waitingCount > 0 ? `(${waitingCount}) ${APP_NAME}` : APP_NAME;
  }
  function isBusy(tab) {
    return tab.status === "working" || tab.status === "waiting";
  }
  function moveToPositionOf(tabs2, movedId, targetId) {
    const moved = tabs2.find((tab) => tab.id === movedId);
    const targetIndex = tabs2.findIndex((tab) => tab.id === targetId);
    if (!moved || targetIndex < 0) return [...tabs2];
    const others = tabs2.filter((tab) => tab.id !== movedId);
    others.splice(targetIndex, 0, moved);
    return others;
  }
  function neighbour(tabs2, id, step) {
    const index = tabs2.findIndex((tab) => tab.id === id);
    return index < 0 ? void 0 : tabs2[index + step];
  }
  function neighbourWrapping(tabs2, id, step) {
    return neighbour(tabs2, id, step) ?? tabs2.at(step === 1 ? 0 : -1);
  }

  // web/src/api.ts
  var HTTP_PAYLOAD_TOO_LARGE = 413;
  var MAX_ERROR_LENGTH = 150;
  var TAB_KINDS = ["claude", "resume", "shell"];
  function isRecord(value) {
    return typeof value === "object" && value !== null;
  }
  function isTab(value) {
    return isRecord(value) && typeof value["id"] === "string" && typeof value["name"] === "string" && typeof value["cwd"] === "string" && TAB_KINDS.includes(value["kind"]) && TAB_STATUSES.includes(value["status"]);
  }
  function parseState(value) {
    if (!isRecord(value) || typeof value["boot_id"] !== "string" || typeof value["default_folder"] !== "string" || !Array.isArray(value["tabs"]) || !value["tabs"].every(isTab)) {
      throw new Error("Unexpected reply from the app");
    }
    return {
      bootId: value["boot_id"],
      defaultFolder: value["default_folder"],
      tabs: value["tabs"]
    };
  }
  async function request(method, path, body) {
    const headers = { "X-CTP": "1" };
    const init = { method, headers };
    if (body instanceof FormData) {
      init.body = body;
    } else if (body) {
      headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(body);
    }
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
  async function fetchState() {
    return parseState(await request("GET", "state"));
  }
  async function createTab(kind, cwd) {
    const created = await request("POST", "tabs", { kind, cwd });
    if (!isRecord(created) || typeof created["id"] !== "string") {
      throw new Error("Unexpected reply from the app");
    }
    return created["id"];
  }
  async function renameTab(id, name) {
    await request("PATCH", `tabs/${id}`, { name });
  }
  async function closeTab(id) {
    await request("DELETE", `tabs/${id}`);
  }
  async function saveOrder(ids) {
    await request("PUT", "order", { ids });
  }
  async function pressKey(id, key) {
    await request("POST", `tabs/${id}/key`, { key });
  }
  async function uploadFile(id, file) {
    const form = new FormData();
    form.append("file", file, file.name || "pasted.png");
    await request("POST", `tabs/${id}/upload`, form);
  }

  // web/src/dom.ts
  function byId(id, type) {
    const element = document.getElementById(id);
    if (!(element instanceof type)) throw new Error(`Missing ${type.name} #${id}`);
    return element;
  }
  function closestElement(event, selector) {
    return event.target instanceof Element ? event.target.closest(selector) : null;
  }

  // web/src/feedback.ts
  var TOAST_DURATION_MS = 4e3;
  var toast = byId("toast", HTMLDivElement);
  var connectionBanner = byId("connection", HTMLDivElement);
  var dialog = byId("dialog", HTMLDialogElement);
  var dialogText = byId("dialog-text", HTMLLabelElement);
  var dialogInput = byId("dialog-input", HTMLInputElement);
  var dialogCancel = byId("dialog-cancel", HTMLButtonElement);
  var dialogConfirm = byId("dialog-confirm", HTMLButtonElement);
  var CONFIRMED = dialogConfirm.value;
  var toastTimer = 0;
  function showToast(message) {
    toast.textContent = message;
    toast.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toast.hidden = true;
    }, TOAST_DURATION_MS);
  }
  function showConnectionLost(isLost) {
    connectionBanner.hidden = !isLost;
  }
  function reportErrors(task) {
    task().catch((error) => {
      showToast(error instanceof Error ? error.message : String(error));
    });
  }
  function openDialog(message, confirmLabel) {
    dialogText.textContent = message;
    dialogConfirm.textContent = confirmLabel;
    dialog.returnValue = "";
    dialog.showModal();
    return new Promise((resolve) => {
      dialog.onclose = () => {
        resolve(dialog.returnValue === CONFIRMED);
      };
    });
  }
  async function askForText(message, confirmLabel, initialValue) {
    dialogInput.hidden = false;
    dialogInput.value = initialValue;
    const answer = openDialog(message, confirmLabel);
    dialogInput.select();
    return await answer ? dialogInput.value.trim() : null;
  }
  async function confirmAction(message, confirmLabel) {
    dialogInput.hidden = true;
    const answer = openDialog(message, confirmLabel);
    dialogCancel.focus();
    return answer;
  }
  function isDialogOpen() {
    return dialog.open;
  }
  dialogCancel.addEventListener("click", () => {
    dialog.close();
  });

  // web/src/menus.ts
  var VIEWPORT_MARGIN = 4;
  var menus = [...document.querySelectorAll(".menu")];
  function closeMenus() {
    for (const menu of menus) menu.hidden = true;
  }
  function isMenuOpen() {
    return menus.some((menu) => !menu.hidden);
  }
  function openMenu(menu, anchor) {
    closeMenus();
    menu.hidden = false;
    const { bottom, left } = anchor.getBoundingClientRect();
    const rightmostLeft = window.innerWidth - menu.offsetWidth - VIEWPORT_MARGIN;
    menu.style.top = `${bottom + 2}px`;
    menu.style.left = `${Math.max(VIEWPORT_MARGIN, Math.min(left, rightmostLeft))}px`;
    menu.querySelector("button:enabled")?.focus();
  }

  // web/src/preferences.ts
  var KEY_PREFIX = "ctp.";
  var MIN_FONT_SIZE = 8;
  var MAX_FONT_SIZE = 28;
  var DEFAULT_FONT_SIZE = 14;
  function read(key) {
    try {
      return localStorage.getItem(KEY_PREFIX + key);
    } catch {
      return null;
    }
  }
  function write(key, value) {
    try {
      localStorage.setItem(KEY_PREFIX + key, value);
    } catch {
      return;
    }
  }
  function clampFontSize(size) {
    return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, size));
  }
  function loadFontSize() {
    return clampFontSize(Number(read("font")) || DEFAULT_FONT_SIZE);
  }
  function saveFontSize(size) {
    write("font", String(size));
  }
  function loadActiveTabId() {
    return read("active");
  }
  function saveActiveTabId(id) {
    write("active", id);
  }

  // web/src/shortcuts.ts
  function shortcutFor(event) {
    if (!event.altKey || event.ctrlKey || event.metaKey) return null;
    if (!event.shiftKey) {
      const digit = /^Digit([1-9])$/.exec(event.code)?.[1];
      return digit === void 0 ? null : { action: "select", position: Number(digit) - 1 };
    }
    switch (event.code) {
      case "KeyN":
        return { action: "new-tab" };
      case "ArrowRight":
        return { action: "step", step: 1 };
      case "ArrowLeft":
        return { action: "step", step: -1 };
      default:
        return null;
    }
  }

  // web/src/tab-bar.ts
  var MAX_NAME_LENGTH = 40;
  var touchScreen = window.matchMedia("(pointer: coarse)");
  var TabBar = class {
    #list = byId("tabs", HTMLUListElement);
    #handlers;
    #tabs = [];
    #activeId = null;
    #drawnContent = "";
    #scrolledToId = null;
    #renamingId = null;
    #draggedId = null;
    constructor(handlers) {
      this.#handlers = handlers;
    }
    get isDragging() {
      return this.#draggedId !== null;
    }
    update(tabs2, activeId2) {
      this.#tabs = tabs2;
      this.#activeId = activeId2;
      if (this.#renamingId !== null || this.isDragging) return;
      const content = JSON.stringify([tabs2, activeId2]);
      if (content === this.#drawnContent) return;
      this.#draw();
      this.#drawnContent = content;
      this.#scrollToActive();
    }
    startRename(id) {
      const tab = this.#tabs.find((candidate) => candidate.id === id);
      const item = this.#itemFor(id);
      if (!tab || !item || this.#renamingId !== null) return;
      this.#renamingId = id;
      const input = document.createElement("input");
      input.value = tab.name;
      input.maxLength = MAX_NAME_LENGTH;
      input.setAttribute("aria-label", "Tab name");
      item.draggable = false;
      item.replaceChildren(input);
      input.select();
      const finish = (isAccepted) => {
        if (this.#renamingId === null) return;
        this.#renamingId = null;
        const name = input.value.trim();
        if (isAccepted && name && name !== tab.name) this.#handlers.onRename(id, name);
        this.#redraw();
        this.#handlers.onEditEnd();
      };
      input.addEventListener("keydown", (event) => {
        if (event.isComposing) return;
        if (event.key === "Enter") finish(true);
        if (event.key === "Escape") finish(false);
      });
      input.addEventListener("blur", () => {
        finish(true);
      });
    }
    #redraw() {
      this.#drawnContent = "";
      this.update(this.#tabs, this.#activeId);
    }
    #itemFor(id) {
      return this.#list.querySelector(`[data-id="${CSS.escape(id)}"]`);
    }
    #scrollToActive() {
      if (this.#activeId === null || this.#activeId === this.#scrolledToId) return;
      const item = this.#itemFor(this.#activeId);
      if (!item) return;
      item.scrollIntoView({ block: "nearest", inline: "nearest" });
      this.#scrolledToId = this.#activeId;
    }
    #draw() {
      const focusedId = document.activeElement?.closest(".tab")?.dataset["id"];
      this.#list.replaceChildren(...this.#tabs.map((tab) => this.#createItem(tab)));
      if (focusedId === void 0) return;
      this.#itemFor(focusedId)?.querySelector(".tab-select")?.focus();
    }
    #createItem(tab) {
      const isActive = tab.id === this.#activeId;
      const item = document.createElement("li");
      item.className = isActive ? "tab active" : "tab";
      item.dataset["id"] = tab.id;
      item.draggable = true;
      item.append(this.#createSelectButton(tab, item, isActive), this.#createCloseButton(tab));
      item.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        this.#handlers.onOpenMenu(tab.id, item);
      });
      this.#makeDraggable(item, tab.id);
      return item;
    }
    #createSelectButton(tab, item, isActive) {
      const dot = document.createElement("span");
      dot.className = `dot ${tab.status}`;
      const name = document.createElement("span");
      name.className = "tab-name";
      name.textContent = tab.name;
      const button = document.createElement("button");
      button.className = "tab-select";
      button.title = `${tab.name}: ${statusLabel(tab.status)}
${tab.cwd}
Right-click for options`;
      button.setAttribute("aria-label", `${tab.name}, ${statusLabel(tab.status)}`);
      if (isActive) button.setAttribute("aria-current", "true");
      button.append(dot, name);
      button.addEventListener("click", (event) => {
        if (touchScreen.matches && isActive) {
          event.stopPropagation();
          this.#handlers.onOpenMenu(tab.id, item);
        } else if (event.detail > 1) {
          this.startRename(tab.id);
        } else {
          this.#handlers.onSelect(tab.id);
        }
      });
      return button;
    }
    #createCloseButton(tab) {
      const button = document.createElement("button");
      button.className = "tab-close";
      button.textContent = "×";
      button.title = "Close tab";
      button.setAttribute("aria-label", `Close ${tab.name}`);
      button.addEventListener("click", () => {
        this.#handlers.onClose(tab.id);
      });
      return button;
    }
    #makeDraggable(item, id) {
      item.addEventListener("dragstart", (event) => {
        this.#draggedId = id;
        event.dataTransfer?.setData("text/plain", id);
      });
      item.addEventListener("dragend", () => {
        this.#draggedId = null;
        this.#redraw();
      });
      item.addEventListener("dragover", (event) => {
        if (!this.isDragging) return;
        event.preventDefault();
        item.classList.add("drop-target");
      });
      item.addEventListener("dragleave", () => {
        item.classList.remove("drop-target");
      });
      item.addEventListener("drop", (event) => {
        const movedId = this.#draggedId;
        if (movedId === null) return;
        event.preventDefault();
        event.stopPropagation();
        this.#draggedId = null;
        item.classList.remove("drop-target");
        if (movedId !== id) this.#handlers.onMove(movedId, id);
      });
    }
  };

  // web/src/terminals.ts
  var READY_CHECK_INTERVAL_MS = 100;
  var MAX_READY_CHECKS = 50;
  function terminalAddress(id, fontSize2) {
    const options = new URLSearchParams({
      arg: id,
      disableLeaveAlert: "true",
      // On high-density screens the WebGL renderer draws nothing and the canvas one draws too large.
      rendererType: "dom",
      fontSize: String(fontSize2)
    });
    return `term/?${options.toString()}`;
  }
  function terminalWindow(frame) {
    return frame.contentWindow;
  }
  var Terminals = class {
    #container = byId("terminals", HTMLElement);
    #frames = /* @__PURE__ */ new Map();
    #handlers;
    #fontSize;
    #activeId = null;
    constructor(handlers, fontSize2) {
      this.#handlers = handlers;
      this.#fontSize = fontSize2;
    }
    show(id) {
      this.#activeId = id;
      if (id !== null && !this.#frames.has(id)) this.#create(id);
      for (const [frameId, frame] of this.#frames) {
        frame.classList.toggle("active", frameId === id);
      }
    }
    focus() {
      const frame = this.#activeId === null ? void 0 : this.#frames.get(this.#activeId);
      if (frame) terminalWindow(frame)?.term?.focus();
    }
    keepOnly(ids) {
      for (const [id, frame] of this.#frames) {
        if (ids.has(id)) continue;
        frame.remove();
        this.#frames.delete(id);
      }
    }
    setFontSize(size) {
      this.#fontSize = size;
      for (const [id, frame] of this.#frames) this.#applyFontSize(id, frame);
    }
    #create(id) {
      const frame = document.createElement("iframe");
      frame.src = terminalAddress(id, this.#fontSize);
      frame.title = "Terminal";
      frame.allow = "clipboard-read; clipboard-write";
      frame.addEventListener("load", () => {
        this.#connect(id, frame);
      });
      this.#frames.set(id, frame);
      this.#container.append(frame);
    }
    #connect(id, frame) {
      const target = terminalWindow(frame);
      if (!target) return;
      target.addEventListener("keydown", this.#handlers.onKeyDown, true);
      target.addEventListener("pointerdown", this.#handlers.onPointerDown, true);
      target.addEventListener(
        "paste",
        (event) => {
          const files = [...event.clipboardData?.files ?? []];
          if (files.length === 0) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          this.#handlers.onFiles(files);
        },
        true
      );
      target.addEventListener("dragover", (event) => {
        event.preventDefault();
      });
      target.addEventListener("drop", (event) => {
        event.preventDefault();
        this.#handlers.onFiles([...event.dataTransfer?.files ?? []]);
      });
      this.#whenReady(id, frame);
    }
    #whenReady(id, frame) {
      let checks = 0;
      const timer = window.setInterval(() => {
        if (!frame.isConnected) {
          window.clearInterval(timer);
          return;
        }
        if (terminalWindow(frame)?.term) {
          window.clearInterval(timer);
          if (this.#activeId === id) this.focus();
          return;
        }
        checks += 1;
        if (checks > MAX_READY_CHECKS) {
          window.clearInterval(timer);
          terminalWindow(frame)?.location.reload();
        }
      }, READY_CHECK_INTERVAL_MS);
    }
    #applyFontSize(id, frame) {
      const target = terminalWindow(frame);
      if (!target?.term) return;
      target.term.options.fontSize = this.#fontSize;
      target.dispatchEvent(new Event("resize"));
      const address = new URL(terminalAddress(id, this.#fontSize), document.baseURI);
      target.history.replaceState(null, "", address);
    }
  };

  // web/src/main.ts
  var POLL_INTERVAL_MS = 2e3;
  var FAILURES_BEFORE_WARNING = 2;
  var newTabButton = byId("new-tab", HTMLButtonElement);
  var newTabMenu = byId("new-tab-menu", HTMLDivElement);
  var tabMenu = byId("tab-menu", HTMLDivElement);
  var emptyMessage = byId("empty", HTMLDivElement);
  var fileInput = byId("file", HTMLInputElement);
  var tabs = [];
  var activeId = loadActiveTabId();
  var defaultFolder = "";
  var bootId = null;
  var menuTabId = null;
  var fontSize = loadFontSize();
  var latestRefresh = 0;
  var terminals = new Terminals(
    { onKeyDown: handleKeyDown, onPointerDown: closeMenus, onFiles: uploadFiles },
    fontSize
  );
  var tabBar = new TabBar({
    onSelect: selectTab,
    onRename: renameTab2,
    onClose: closeTab2,
    onMove: moveTab,
    onOpenMenu: openTabMenu,
    onEditEnd: () => {
      terminals.focus();
    }
  });
  function draw() {
    document.title = windowTitle(tabs);
    emptyMessage.hidden = bootId === null || tabs.length > 0;
    terminals.show(activeId);
    tabBar.update(tabs, activeId);
  }
  function replaceTabs(changed) {
    latestRefresh += 1;
    tabs = changed;
    draw();
  }
  async function refresh() {
    latestRefresh += 1;
    const thisRefresh = latestRefresh;
    const state = await fetchState();
    if (thisRefresh !== latestRefresh) return;
    const hasRestarted = bootId !== null && bootId !== state.bootId;
    if (hasRestarted) terminals.keepOnly(/* @__PURE__ */ new Set());
    bootId = state.bootId;
    defaultFolder = state.defaultFolder;
    tabs = state.tabs;
    terminals.keepOnly(new Set(tabs.map((tab) => tab.id)));
    if (!tabs.some((tab) => tab.id === activeId)) activeId = tabs[0]?.id ?? null;
    draw();
  }
  function selectTab(id) {
    activeId = id;
    saveActiveTabId(id);
    draw();
    terminals.focus();
  }
  function createTab2(kind, folder = "") {
    reportErrors(async () => {
      const id = await createTab(kind, folder);
      await refresh();
      selectTab(id);
    });
  }
  function createTabInFolder() {
    reportErrors(async () => {
      const folder = await askForText("Start Claude in which folder?", "Open", defaultFolder);
      if (folder) createTab2("claude", folder);
      else terminals.focus();
    });
  }
  function renameTab2(id, name) {
    replaceTabs(tabs.map((tab) => tab.id === id ? { ...tab, name } : tab));
    reportErrors(() => renameTab(id, name));
  }
  function moveTab(movedId, targetId) {
    replaceTabs(moveToPositionOf(tabs, movedId, targetId));
    reportErrors(() => saveOrder(tabs.map((tab) => tab.id)));
  }
  function closeTab2(id) {
    reportErrors(async () => {
      const tab = tabs.find((candidate) => candidate.id === id);
      if (!tab) return;
      if (isBusy(tab) && !await confirmAction(`${tab.name} is still busy. Close it?`, "Close tab")) {
        return;
      }
      const nextTab = neighbour(tabs, id, 1) ?? neighbour(tabs, id, -1);
      await closeTab(id);
      if (id === activeId) activeId = nextTab?.id ?? null;
      await refresh();
      terminals.focus();
    });
  }
  function uploadFiles(files) {
    if (files.length === 0) return;
    const tabId = activeId;
    if (tabId === null) {
      showToast("Open a tab first");
      return;
    }
    showToast("Uploading…");
    reportErrors(async () => {
      for (const file of files) await uploadFile(tabId, file);
      showToast(
        files.length === 1 ? "Uploaded. The path is at your prompt." : `Uploaded ${files.length} files. Their paths are at your prompt.`
      );
      terminals.focus();
    });
  }
  function changeFontSize(delta) {
    fontSize = clampFontSize(fontSize + delta);
    saveFontSize(fontSize);
    terminals.setFontSize(fontSize);
    terminals.focus();
  }
  function openTabMenu(id, anchor) {
    menuTabId = id;
    const setEnabled = (action, isEnabled) => {
      const button = tabMenu.querySelector(`[data-action="${action}"]`);
      if (button) button.disabled = !isEnabled;
    };
    setEnabled("move-left", neighbour(tabs, id, -1) !== void 0);
    setEnabled("move-right", neighbour(tabs, id, 1) !== void 0);
    openMenu(tabMenu, anchor);
  }
  function runTabMenuAction(id, action) {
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
        closeTab2(id);
        break;
      default:
        break;
    }
  }
  function runShortcut(shortcut) {
    if (shortcut.action === "new-tab") {
      createTab2("claude");
      return;
    }
    const target = shortcut.action === "select" ? tabs[shortcut.position] : neighbourWrapping(tabs, activeId, shortcut.step);
    if (target) selectTab(target.id);
  }
  function handleKeyDown(event) {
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
    else if (action === "claude" || action === "resume" || action === "shell") createTab2(action);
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
    uploadFiles([...fileInput.files ?? []]);
    fileInput.value = "";
  });
  byId("smaller", HTMLButtonElement).addEventListener("click", () => {
    changeFontSize(-1);
  });
  byId("larger", HTMLButtonElement).addEventListener("click", () => {
    changeFontSize(1);
  });
  var keyBar = byId("key-bar", HTMLDivElement);
  keyBar.addEventListener("mousedown", (event) => {
    event.preventDefault();
  });
  keyBar.addEventListener("click", (event) => {
    const key = closestElement(event, "button")?.dataset["key"];
    const tabId = activeId;
    if (key === void 0 || tabId === null) return;
    reportErrors(() => pressKey(tabId, key));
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
    uploadFiles([...event.dataTransfer?.files ?? []]);
  });
  var consecutiveFailures = 0;
  async function poll() {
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
})();
