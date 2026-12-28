// Built from web/src/terminal-page/main.ts. Edit that file, then run: npm run build
"use strict";
(() => {
  // web/src/terminal-page/osc52.ts
  var MAX_BASE64_LENGTH = 1e6;
  function decodeOsc52(data) {
    const separator = data.indexOf(";");
    if (separator < 0) return { kind: "invalid" };
    const payload = data.slice(separator + 1);
    if (payload === "?") return { kind: "read" };
    if (payload.length > MAX_BASE64_LENGTH) return { kind: "oversize" };
    try {
      const bytes = Uint8Array.from(atob(payload), (character) => character.charCodeAt(0));
      return { kind: "write", text: new TextDecoder().decode(bytes) };
    } catch {
      return { kind: "invalid" };
    }
  }

  // web/src/terminal-page/main.ts
  var OSC_CLIPBOARD = 52;
  var SUCCESS_DURATION_MS = 1500;
  var FAILURE_DURATION_MS = 5e3;
  var LINE_BREAK_INPUT = "\\\r";
  var toast = document.createElement("div");
  toast.setAttribute("role", "status");
  toast.style.cssText = "position:fixed;right:12px;bottom:12px;z-index:10;padding:6px 10px;border-radius:4px;font:13px sans-serif;background:#1a1b26;border:1px solid;pointer-events:none";
  toast.hidden = true;
  document.body.append(toast);
  var toastTimer = 0;
  function showCopyResult(isCopied) {
    toast.textContent = isCopied ? "Copied to clipboard" : "The browser blocked the copy. Hold Shift (Option on Mac) while dragging instead.";
    toast.style.color = isCopied ? "#c0caf5" : "#e0af68";
    toast.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(
      () => {
        toast.hidden = true;
      },
      isCopied ? SUCCESS_DURATION_MS : FAILURE_DURATION_MS
    );
  }
  function copyWithoutClipboardApi(text) {
    let isCopied = false;
    const onCopy = (event) => {
      event.clipboardData?.setData("text/plain", text);
      event.preventDefault();
      event.stopImmediatePropagation();
      isCopied = true;
    };
    document.addEventListener("copy", onCopy, true);
    document.execCommand("copy");
    document.removeEventListener("copy", onCopy, true);
    return isCopied;
  }
  async function copy(text) {
    if (!window.isSecureContext) return copyWithoutClipboardApi(text);
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return copyWithoutClipboardApi(text);
    }
  }
  function handleClipboardSequence(data) {
    const result = decodeOsc52(data);
    if (result.kind === "write" && result.text) void copy(result.text).then(showCopyResult);
    return true;
  }
  function isShiftEnter(event) {
    return event.key === "Enter" && event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey;
  }
  function extend(terminal) {
    terminal.parser.registerOscHandler(OSC_CLIPBOARD, handleClipboardSequence);
    terminal.attachCustomKeyEventHandler((event) => {
      if (!isShiftEnter(event)) return true;
      if (event.type === "keydown") terminal.input(LINE_BREAK_INPUT, true);
      return false;
    });
  }
  var page = window;
  var currentTerminal = page.term;
  if (currentTerminal) extend(currentTerminal);
  Object.defineProperty(page, "term", {
    get: () => currentTerminal,
    set: (terminal) => {
      currentTerminal = terminal;
      extend(terminal);
    }
  });
})();
