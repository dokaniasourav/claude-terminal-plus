import { byId } from "./dom.js";

interface TerminalWindow extends Window {
  term?: {
    readonly options: { fontSize: number };
    focus(): void;
  };
}

interface TerminalHandlers {
  readonly onKeyDown: (event: KeyboardEvent) => void;
  readonly onPointerDown: () => void;
  readonly onFiles: (files: File[]) => void;
}

const READY_CHECK_INTERVAL_MS = 100;
const MAX_READY_CHECKS = 50;

function terminalAddress(id: string, fontSize: number): string {
  const options = new URLSearchParams({
    arg: id,
    disableLeaveAlert: "true",
    // On high-density screens the WebGL renderer draws nothing and the canvas one draws too large.
    rendererType: "dom",
    fontSize: String(fontSize),
  });
  return `term/?${options.toString()}`;
}

function terminalWindow(frame: HTMLIFrameElement): TerminalWindow | null {
  return frame.contentWindow;
}

export class Terminals {
  readonly #container = byId("terminals", HTMLElement);
  readonly #frames = new Map<string, HTMLIFrameElement>();
  readonly #handlers: TerminalHandlers;
  #fontSize: number;
  #activeId: string | null = null;

  constructor(handlers: TerminalHandlers, fontSize: number) {
    this.#handlers = handlers;
    this.#fontSize = fontSize;
  }

  show(id: string | null): void {
    this.#activeId = id;
    if (id !== null && !this.#frames.has(id)) this.#create(id);
    for (const [frameId, frame] of this.#frames) {
      frame.classList.toggle("active", frameId === id);
    }
  }

  focus(): void {
    const frame = this.#activeId === null ? undefined : this.#frames.get(this.#activeId);
    if (frame) terminalWindow(frame)?.term?.focus();
  }

  keepOnly(ids: ReadonlySet<string>): void {
    for (const [id, frame] of this.#frames) {
      if (ids.has(id)) continue;
      frame.remove();
      this.#frames.delete(id);
    }
  }

  setFontSize(size: number): void {
    this.#fontSize = size;
    for (const [id, frame] of this.#frames) this.#applyFontSize(id, frame);
  }

  #create(id: string): void {
    const frame = document.createElement("iframe");
    frame.src = terminalAddress(id, this.#fontSize);
    frame.title = "Terminal";
    frame.allow = "clipboard-read; clipboard-write";
    frame.addEventListener("load", () => {
      this.#connect(id, frame);
    });
    this.#frames.set(id, frame);
    this.#container.append(frame);
  }

  #connect(id: string, frame: HTMLIFrameElement): void {
    const target = terminalWindow(frame);
    if (!target) return;
    // Capture phase, so these run before the terminal handles the event.
    target.addEventListener("keydown", this.#handlers.onKeyDown, true);
    target.addEventListener("pointerdown", this.#handlers.onPointerDown, true);
    target.addEventListener(
      "paste",
      (event) => {
        const files = [...(event.clipboardData?.files ?? [])];
        if (files.length === 0) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        this.#handlers.onFiles(files);
      },
      true,
    );
    target.addEventListener("dragover", (event) => {
      event.preventDefault();
    });
    target.addEventListener("drop", (event) => {
      event.preventDefault();
      this.#handlers.onFiles([...(event.dataTransfer?.files ?? [])]);
    });
    this.#whenReady(id, frame);
  }

  #whenReady(id: string, frame: HTMLIFrameElement): void {
    let checks = 0;
    const timer = window.setInterval(() => {
      if (!frame.isConnected) {
        window.clearInterval(timer);
        return;
      }
      if (terminalWindow(frame)?.term) {
        window.clearInterval(timer);
        if (this.#activeId === id) this.focus();
        return;
      }
      checks += 1;
      if (checks > MAX_READY_CHECKS) {
        // The app was still starting and answered with an error page.
        window.clearInterval(timer);
        terminalWindow(frame)?.location.reload();
      }
    }, READY_CHECK_INTERVAL_MS);
  }

  #applyFontSize(id: string, frame: HTMLIFrameElement): void {
    const target = terminalWindow(frame);
    if (!target?.term) return;
    target.term.options.fontSize = this.#fontSize;
    target.dispatchEvent(new Event("resize"));
    // ttyd reads the size from its address again whenever it reconnects.
    const address = new URL(terminalAddress(id, this.#fontSize), document.baseURI);
    target.history.replaceState(null, "", address);
  }
}
