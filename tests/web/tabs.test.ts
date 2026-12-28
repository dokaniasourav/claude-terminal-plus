import { describe, expect, test } from "vitest";
import {
  isBusy,
  moveToPositionOf,
  neighbour,
  neighbourWrapping,
  statusLabel,
  TAB_STATUSES,
  windowTitle,
  type Tab,
  type TabStatus,
} from "../../web/src/tabs.js";

function tab(id: string, status: TabStatus = "idle"): Tab {
  return { id, name: id, kind: "shell", cwd: "/", status };
}

const tabs = [tab("a"), tab("b"), tab("c")];
const ids = (list: readonly Tab[]): string => list.map(({ id }) => id).join("");

describe("moveToPositionOf", () => {
  test.each([
    ["a", "c", "bca"],
    ["c", "a", "cab"],
    ["a", "b", "bac"],
    ["a", "a", "abc"],
    ["x", "a", "abc"],
    ["a", "x", "abc"],
  ])("%s to %s gives %s", (movedId, targetId, expected) => {
    expect(ids(moveToPositionOf(tabs, movedId, targetId))).toBe(expected);
    expect(ids(tabs)).toBe("abc");
  });
});

test("neighbours stop at the ends unless wrapping", () => {
  expect(neighbour(tabs, "a", 1)?.id).toBe("b");
  expect(neighbour(tabs, "a", -1)).toBeUndefined();
  expect(neighbour(tabs, "c", 1)).toBeUndefined();
  expect(neighbour(tabs, null, 1)).toBeUndefined();
  expect(neighbourWrapping(tabs, "a", -1)?.id).toBe("c");
  expect(neighbourWrapping(tabs, "c", 1)?.id).toBe("a");
  expect(neighbourWrapping([], null, 1)).toBeUndefined();
});

test("the window title counts waiting tabs", () => {
  expect(windowTitle(tabs)).toBe("Claude Terminal Plus");
  expect(windowTitle([tab("a", "waiting"), tab("b", "waiting")])).toBe("(2) Claude Terminal Plus");
});

test("only working and waiting tabs are busy", () => {
  expect(TAB_STATUSES.filter((status) => isBusy(tab("a", status)))).toEqual(["working", "waiting"]);
  expect(new Set(TAB_STATUSES.map(statusLabel)).size).toBe(TAB_STATUSES.length);
});
