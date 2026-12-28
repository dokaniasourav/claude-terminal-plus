import { expect, test } from "vitest";
import { shortcutFor } from "../../web/src/shortcuts.js";

const NO_MODIFIERS = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };
const ALT = { ...NO_MODIFIERS, altKey: true };
const ALT_SHIFT = { ...ALT, shiftKey: true };

test.each([
  [
    { ...ALT, code: "Digit1" },
    { action: "select", position: 0 },
  ],
  [
    { ...ALT, code: "Digit9" },
    { action: "select", position: 8 },
  ],
  [{ ...ALT_SHIFT, code: "KeyN" }, { action: "new-tab" }],
  [
    { ...ALT_SHIFT, code: "ArrowRight" },
    { action: "step", step: 1 },
  ],
  [
    { ...ALT_SHIFT, code: "ArrowLeft" },
    { action: "step", step: -1 },
  ],
  [{ ...ALT, code: "Digit0" }, null],
  [{ ...ALT, code: "ArrowLeft" }, null],
  [{ ...ALT_SHIFT, code: "Digit1" }, null],
  [{ ...ALT_SHIFT, code: "KeyN", ctrlKey: true }, null],
  [{ ...ALT, code: "Digit1", metaKey: true }, null],
  [{ ...NO_MODIFIERS, code: "Digit1" }, null],
])("%o gives %o", (event, expected) => {
  expect(shortcutFor(event)).toEqual(expected);
});
