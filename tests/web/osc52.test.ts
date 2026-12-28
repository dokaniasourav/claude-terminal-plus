import { expect, test } from "vitest";
import { decodeOsc52 } from "../../web/src/terminal-page/osc52.js";

test.each([
  ["c;aGk=", { kind: "write", text: "hi" }],
  [`;${Buffer.from("copied ✓").toString("base64")}`, { kind: "write", text: "copied ✓" }],
  ["c;", { kind: "write", text: "" }],
  ["c;?", { kind: "read" }],
  ["c;***", { kind: "invalid" }],
  ["no separator", { kind: "invalid" }],
  [`c;${"A".repeat(1_000_004)}`, { kind: "oversize" }],
])("%.20s", (sequence, expected) => {
  expect(decodeOsc52(sequence)).toEqual(expected);
});
