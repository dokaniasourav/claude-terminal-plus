import { afterEach, beforeEach, expect, test, vi } from "vitest";
import * as preferences from "../../web/src/preferences.js";

const stored = new Map<string, string>();

beforeEach(() => {
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  stored.clear();
});

test("remembers the font size within limits", () => {
  expect(preferences.loadFontSize()).toBe(14);
  preferences.saveFontSize(20);
  expect(preferences.loadFontSize()).toBe(20);
  preferences.saveFontSize(500);
  expect(preferences.loadFontSize()).toBe(28);
  stored.set("ctp.font", "garbage");
  expect(preferences.loadFontSize()).toBe(14);
});

test("works when the browser blocks storage", () => {
  const refuse = (): never => {
    throw new DOMException("denied", "SecurityError");
  };
  vi.stubGlobal("localStorage", { getItem: refuse, setItem: refuse });
  expect(() => {
    preferences.saveActiveTabId("t1");
  }).not.toThrow();
  expect(preferences.loadActiveTabId()).toBeNull();
});
