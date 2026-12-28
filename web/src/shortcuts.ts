export type Shortcut =
  | { readonly action: "select"; readonly position: number }
  | { readonly action: "new-tab" }
  | { readonly action: "step"; readonly step: 1 | -1 };

type KeyInput = Pick<KeyboardEvent, "code" | "altKey" | "ctrlKey" | "metaKey" | "shiftKey">;

// Matches physical keys: Alt changes event.key on macOS.
export function shortcutFor(event: KeyInput): Shortcut | null {
  if (!event.altKey || event.ctrlKey || event.metaKey) return null;
  if (!event.shiftKey) {
    const digit = /^Digit([1-9])$/.exec(event.code)?.[1];
    return digit === undefined ? null : { action: "select", position: Number(digit) - 1 };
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
