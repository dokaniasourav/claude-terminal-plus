import { decodeOsc52 } from "./osc52.js";

interface Terminal {
  readonly parser: {
    registerOscHandler(code: number, handler: (data: string) => boolean): void;
  };
  attachCustomKeyEventHandler(handler: (event: KeyboardEvent) => boolean): void;
  input(data: string, isUserInput: boolean): void;
}

const OSC_CLIPBOARD = 52;
const SUCCESS_DURATION_MS = 1500;
const FAILURE_DURATION_MS = 5000;
// Claude Code and bash both read backslash + return as a line break.
const LINE_BREAK_INPUT = "\\\r";

const toast = document.createElement("div");
toast.setAttribute("role", "status");
toast.style.cssText =
  "position:fixed;right:12px;bottom:12px;z-index:10;padding:6px 10px;border-radius:4px;" +
  "font:13px sans-serif;background:#1a1b26;border:1px solid;pointer-events:none";
toast.hidden = true;
document.body.append(toast);

let toastTimer = 0;

function showCopyResult(isCopied: boolean): void {
  toast.textContent = isCopied
    ? "Copied to clipboard"
    : "The browser blocked the copy. Hold Shift (Option on Mac) while dragging instead.";
  toast.style.color = isCopied ? "#c0caf5" : "#e0af68";
  toast.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(
    () => {
      toast.hidden = true;
    },
    isCopied ? SUCCESS_DURATION_MS : FAILURE_DURATION_MS,
  );
}

// The Clipboard API is missing when Home Assistant is opened over plain HTTP.
function copyWithoutClipboardApi(text: string): boolean {
  let isCopied = false;
  const onCopy = (event: ClipboardEvent): void => {
    event.clipboardData?.setData("text/plain", text);
    event.preventDefault();
    event.stopImmediatePropagation();
    isCopied = true;
  };
  document.addEventListener("copy", onCopy, true);
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- no other API works without HTTPS
  document.execCommand("copy");
  document.removeEventListener("copy", onCopy, true);
  return isCopied;
}

async function copy(text: string): Promise<boolean> {
  if (!window.isSecureContext) return copyWithoutClipboardApi(text);
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copyWithoutClipboardApi(text);
  }
}

function handleClipboardSequence(data: string): boolean {
  const result = decodeOsc52(data);
  if (result.kind === "write" && result.text) void copy(result.text).then(showCopyResult);
  // Read requests stay unanswered: a reply would hand the clipboard to any program.
  return true;
}

function isShiftEnter(event: KeyboardEvent): boolean {
  return (
    event.key === "Enter" && event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey
  );
}

function extend(terminal: Terminal): void {
  terminal.parser.registerOscHandler(OSC_CLIPBOARD, handleClipboardSequence);
  terminal.attachCustomKeyEventHandler((event) => {
    if (!isShiftEnter(event)) return true;
    if (event.type === "keydown") terminal.input(LINE_BREAK_INPUT, true);
    return false;
  });
}

// ttyd publishes its terminal as window.term, before or after this script runs.
const page = window as Window & { term?: Terminal };
let currentTerminal = page.term;
if (currentTerminal) extend(currentTerminal);
Object.defineProperty(page, "term", {
  get: () => currentTerminal,
  set: (terminal: Terminal) => {
    currentTerminal = terminal;
    extend(terminal);
  },
});
