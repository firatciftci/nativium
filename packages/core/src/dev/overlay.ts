import { own } from "./inspector/dom.ts";

const HINT = "Tapping or saving a fix closes it.";

const overlays: { shown: HTMLElement | null } = { shown: null };

export function hideError(): void {
  overlays.shown?.remove();
  overlays.shown = null;
}

export function showError(text: string, frame?: string): void {
  hideError();
  const overlay = own(document.createElement("div"));
  overlay.setAttribute("role", "alert");
  overlay.style.cssText =
    "position: fixed; inset: 0; z-index: 2147483647; overflow: auto; margin: 0; padding: max(16px, env(safe-area-inset-top)) max(16px, env(safe-area-inset-right)) max(16px, env(safe-area-inset-bottom)) max(16px, env(safe-area-inset-left)); background: rgba(24, 24, 27, 0.96); color: #fafafa; font: 12px/1.5 ui-monospace, monospace; box-sizing: border-box;";
  const [message = "", ...stack] = text.split("\n");
  const title = own(document.createElement("p"));
  title.style.cssText =
    "margin: 0 0 12px; color: #f87171; font-size: 14px; font-weight: 600; white-space: pre-wrap; overflow-wrap: anywhere;";
  title.textContent = message;
  overlay.append(title);
  for (const [body, color] of [
    [frame, "#fde68a"],
    [stack.join("\n"), "#a1a1aa"],
  ] as const) {
    if (body == null || body === "") continue;
    const block = own(document.createElement("pre"));
    block.style.cssText = `margin: 0 0 12px; color: ${color}; white-space: pre-wrap; overflow-wrap: anywhere; font: inherit;`;
    block.textContent = body;
    overlay.append(block);
  }
  const hint = own(document.createElement("p"));
  hint.style.cssText = "margin: 0; color: #71717a;";
  hint.textContent = HINT;
  overlay.append(hint);
  overlay.addEventListener("click", hideError);
  for (const child of overlay.querySelectorAll("*")) own(child);
  document.documentElement.append(overlay);
  overlays.shown = overlay;
}
