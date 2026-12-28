import { byId } from "./dom.js";

const TOAST_DURATION_MS = 4000;

const toast = byId("toast", HTMLDivElement);
const connectionBanner = byId("connection", HTMLDivElement);
const dialog = byId("dialog", HTMLDialogElement);
const dialogText = byId("dialog-text", HTMLLabelElement);
const dialogInput = byId("dialog-input", HTMLInputElement);
const dialogCancel = byId("dialog-cancel", HTMLButtonElement);
const dialogConfirm = byId("dialog-confirm", HTMLButtonElement);
const CONFIRMED = dialogConfirm.value;

let toastTimer = 0;

export function showToast(message: string): void {
  toast.textContent = message;
  toast.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, TOAST_DURATION_MS);
}

export function showConnectionLost(isLost: boolean): void {
  connectionBanner.hidden = !isLost;
}

export function reportErrors(task: () => Promise<void>): void {
  task().catch((error: unknown) => {
    showToast(error instanceof Error ? error.message : String(error));
  });
}

// window.prompt and window.confirm do nothing in some app web views.
function openDialog(message: string, confirmLabel: string): Promise<boolean> {
  dialogText.textContent = message;
  dialogConfirm.textContent = confirmLabel;
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.onclose = () => {
      resolve(dialog.returnValue === CONFIRMED);
    };
  });
}

export async function askForText(
  message: string,
  confirmLabel: string,
  initialValue: string,
): Promise<string | null> {
  dialogInput.hidden = false;
  dialogInput.value = initialValue;
  const answer = openDialog(message, confirmLabel);
  dialogInput.select();
  return (await answer) ? dialogInput.value.trim() : null;
}

export async function confirmAction(message: string, confirmLabel: string): Promise<boolean> {
  dialogInput.hidden = true;
  const answer = openDialog(message, confirmLabel);
  dialogCancel.focus();
  return answer;
}

export function isDialogOpen(): boolean {
  return dialog.open;
}

dialogCancel.addEventListener("click", () => {
  dialog.close();
});
