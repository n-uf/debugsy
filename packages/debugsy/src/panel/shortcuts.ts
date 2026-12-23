/** The panel's page-wide keys: the toggle, and Escape while the panel has the focus. The rest stay the app's. */
import type { ShortcutSpec } from "./types";

export const DEFAULT_SHORTCUT: ShortcutSpec = { code: "KeyD", alt: true, shift: true };

/** The key by its place, since Alt changes the letter it types, and exactly these modifiers */
export const matchesShortcut = (event: KeyboardEvent, { code, alt, shift, ctrl, meta }: ShortcutSpec): boolean =>
  event.code === code &&
  event.altKey === !!alt &&
  event.shiftKey === !!shift &&
  event.ctrlKey === !!ctrl &&
  event.metaKey === !!meta;

/** Whether keys typed there are text. Takes what `composedPath` starts with: `target` stops at a shadow host. */
export function isEditable(target: EventTarget | undefined): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable;
}

export const shortcutLabel = ({ code, alt, shift, ctrl, meta }: ShortcutSpec): string =>
  [ctrl && "Ctrl", alt && "Alt", shift && "Shift", meta && "Meta", code.replace(/^(Key|Digit)/, "")].filter(Boolean).join("+");

export interface KeyActions {
  readonly shadow: ShadowRoot;
  /** Read at every key, so a changed prop counts at once */
  shortcut(): ShortcutSpec | false;
  toggle(): void;
  isPicking(): boolean;
  /** Closes the innermost thing that's open */
  escape(): void;
}

/** Returns the call that stops listening */
export function listenForKeys({ shadow, shortcut, toggle, isPicking, escape }: KeyActions): () => void {
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      if (!isPicking() && shadow.activeElement === null) return;
      // This one was for the panel: a dialog of the app's stays open
      event.preventDefault();
      event.stopImmediatePropagation();
      escape();
      return;
    }
    const spec = shortcut();
    if (!spec || event.repeat || !matchesShortcut(event, spec) || isEditable(event.composedPath()[0])) return;
    event.preventDefault();
    toggle();
  };
  // On the way down, ahead of any handler in the app that stops the event
  window.addEventListener("keydown", onKeyDown, true);
  return () => window.removeEventListener("keydown", onKeyDown, true);
}
