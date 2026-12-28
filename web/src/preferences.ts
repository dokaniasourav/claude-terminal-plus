const KEY_PREFIX = "ctp.";
const MIN_FONT_SIZE = 8;
const MAX_FONT_SIZE = 28;
const DEFAULT_FONT_SIZE = 14;

// Storage access throws when the browser blocks site data.
function read(key: string): string | null {
  try {
    return localStorage.getItem(KEY_PREFIX + key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(KEY_PREFIX + key, value);
  } catch {
    return;
  }
}

export function clampFontSize(size: number): number {
  return Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, size));
}

export function loadFontSize(): number {
  return clampFontSize(Number(read("font")) || DEFAULT_FONT_SIZE);
}

export function saveFontSize(size: number): void {
  write("font", String(size));
}

export function loadActiveTabId(): string | null {
  return read("active");
}

export function saveActiveTabId(id: string): void {
  write("active", id);
}
