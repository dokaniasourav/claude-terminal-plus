import { byId } from "./dom.js";
import { statusLabel, type Tab } from "./tabs.js";

interface TabBarHandlers {
  readonly onSelect: (id: string) => void;
  readonly onRename: (id: string, name: string) => void;
  readonly onClose: (id: string) => void;
  readonly onMove: (movedId: string, targetId: string) => void;
  readonly onOpenMenu: (id: string, anchor: Element) => void;
  readonly onEditEnd: () => void;
}

const MAX_NAME_LENGTH = 40;
const touchScreen = window.matchMedia("(pointer: coarse)");

export class TabBar {
  readonly #list = byId("tabs", HTMLUListElement);
  readonly #handlers: TabBarHandlers;
  #tabs: readonly Tab[] = [];
  #activeId: string | null = null;
  #drawnContent = "";
  #scrolledToId: string | null = null;
  #renamingId: string | null = null;
  #draggedId: string | null = null;

  constructor(handlers: TabBarHandlers) {
    this.#handlers = handlers;
  }

  get isDragging(): boolean {
    return this.#draggedId !== null;
  }

  update(tabs: readonly Tab[], activeId: string | null): void {
    this.#tabs = tabs;
    this.#activeId = activeId;
    if (this.#renamingId !== null || this.isDragging) return;
    const content = JSON.stringify([tabs, activeId]);
    if (content === this.#drawnContent) return;
    this.#draw();
    this.#drawnContent = content;
    this.#scrollToActive();
  }

  startRename(id: string): void {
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

    const finish = (isAccepted: boolean): void => {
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

  #redraw(): void {
    this.#drawnContent = "";
    this.update(this.#tabs, this.#activeId);
  }

  #itemFor(id: string): HTMLLIElement | null {
    return this.#list.querySelector<HTMLLIElement>(`[data-id="${CSS.escape(id)}"]`);
  }

  #scrollToActive(): void {
    if (this.#activeId === null || this.#activeId === this.#scrolledToId) return;
    const item = this.#itemFor(this.#activeId);
    if (!item) return;
    item.scrollIntoView({ block: "nearest", inline: "nearest" });
    this.#scrolledToId = this.#activeId;
  }

  #draw(): void {
    const focusedId = document.activeElement?.closest<HTMLElement>(".tab")?.dataset["id"];
    this.#list.replaceChildren(...this.#tabs.map((tab) => this.#createItem(tab)));
    if (focusedId === undefined) return;
    this.#itemFor(focusedId)?.querySelector<HTMLButtonElement>(".tab-select")?.focus();
  }

  #createItem(tab: Tab): HTMLLIElement {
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

  #createSelectButton(tab: Tab, item: HTMLLIElement, isActive: boolean): HTMLButtonElement {
    const dot = document.createElement("span");
    dot.className = `dot ${tab.status}`;
    const name = document.createElement("span");
    name.className = "tab-name";
    name.textContent = tab.name;

    const button = document.createElement("button");
    button.className = "tab-select";
    button.title = `${tab.name}: ${statusLabel(tab.status)}\n${tab.cwd}\nRight-click for options`;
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

  #createCloseButton(tab: Tab): HTMLButtonElement {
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

  #makeDraggable(item: HTMLLIElement, id: string): void {
    item.addEventListener("dragstart", (event) => {
      this.#draggedId = id;
      // Firefox only starts a drag that carries data.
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
}
