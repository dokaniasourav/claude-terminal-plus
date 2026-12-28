import { afterEach, beforeEach, expect, test, vi } from "vitest";
import * as api from "../../web/src/api.js";

const TAB = { id: "t1", name: "One", kind: "claude", cwd: "/config", status: "idle" };
const STATE = { boot_id: "b", default_folder: "/config", tabs: [TAB] };
const fetchMock = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

test("reads the state", async () => {
  fetchMock.mockResolvedValue(Response.json(STATE));
  expect(await api.fetchState()).toEqual({ bootId: "b", defaultFolder: "/config", tabs: [TAB] });
});

test.each([
  null,
  "text",
  {},
  { ...STATE, boot_id: 1 },
  { ...STATE, tabs: {} },
  { ...STATE, tabs: [{ ...TAB, status: "new" }] },
  { ...STATE, tabs: [{ ...TAB, kind: "new" }] },
  { ...STATE, tabs: [{ ...TAB, name: undefined }] },
])("rejects the malformed state %j", (state) => {
  expect(() => api.parseState(state)).toThrow("Unexpected reply");
});

test("sends writes with the required header", async () => {
  fetchMock.mockImplementation(() => Promise.resolve(Response.json({ id: "t2" })));
  expect(await api.createTab("shell", "/opt")).toBe("t2");
  await api.renameTab("t2", "New");
  await api.saveOrder(["t2"]);
  await api.pressKey("t2", "Up");
  await api.closeTab("t2");
  const requests = fetchMock.mock.calls.map(([url, init]) => [init?.method, url, init?.body]);
  expect(requests).toEqual([
    ["POST", "api/tabs", '{"kind":"shell","cwd":"/opt"}'],
    ["PATCH", "api/tabs/t2", '{"name":"New"}'],
    ["PUT", "api/order", '{"ids":["t2"]}'],
    ["POST", "api/tabs/t2/key", '{"key":"Up"}'],
    ["DELETE", "api/tabs/t2", undefined],
  ]);
  for (const [, init] of fetchMock.mock.calls) {
    expect(new Headers(init?.headers).get("X-CTP")).toBe("1");
  }
});

test("names pasted files that have no name", async () => {
  fetchMock.mockResolvedValue(Response.json({}));
  await api.uploadFile("t1", new File(["x"], ""));
  const body = fetchMock.mock.calls[0]?.[1]?.body as FormData;
  expect((body.get("file") as File).name).toBe("pasted.png");
});

test.each([
  [413, "<html>", "File is too large (15 MB limit)"],
  [409, "Limit of 12 tabs reached", "Limit of 12 tabs reached"],
  [502, "", "Error 502"],
])("explains HTTP %i", async (status, text, expected) => {
  fetchMock.mockResolvedValue(new Response(text, { status }));
  await expect(api.closeTab("t1")).rejects.toThrow(expected);
});

test("rejects a new tab without an id", async () => {
  fetchMock.mockResolvedValue(Response.json({}));
  await expect(api.createTab("shell", "")).rejects.toThrow("Unexpected reply");
});
