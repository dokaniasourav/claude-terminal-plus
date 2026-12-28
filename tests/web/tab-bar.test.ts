// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from "vitest";
import type { Tab } from "../../web/src/tabs.js";

const firstTab: Tab = { id: "first", name: "First", kind: "shell", cwd: "/", status: "idle" };
const newTab: Tab = { ...firstTab, id: "new", name: "New" };
const scrolledTo: (string | undefined)[] = [];

beforeEach(() => {
  document.body.innerHTML = '<ul id="tabs"></ul>';
  scrolledTo.length = 0;
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.stubGlobal("CSS", { escape: (text: string) => text });
  Element.prototype.scrollIntoView = function (this: HTMLElement) {
    scrolledTo.push(this.dataset["id"]);
  };
});

test("scrolls once to a tab that was selected before it was listed", async () => {
  const { TabBar } = await import("../../web/src/tab-bar.js");
  const ignore = vi.fn();
  const tabBar = new TabBar({
    onSelect: ignore,
    onRename: ignore,
    onClose: ignore,
    onMove: ignore,
    onOpenMenu: ignore,
    onEditEnd: ignore,
  });
  tabBar.update([firstTab], newTab.id);
  tabBar.update([firstTab, newTab], newTab.id);
  tabBar.update([firstTab, { ...newTab, status: "working" }], newTab.id);
  expect(scrolledTo).toEqual([newTab.id]);
});
