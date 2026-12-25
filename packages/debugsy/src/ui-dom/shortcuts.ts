/**
 * The keys of a panel in a shadow root. Its own count only while the focus is in it; the page's stay the page's. One
 * key may count everywhere: the one that shows the panel.
 *
 * All of it is heard on the window, on the way down: ahead of any handler on the document or an element, and ahead of
 * the window's own that were added later. One the page added to the window's capture earlier hears the key first, which
 * nothing here can change: mount the host early.
 */

export interface ShortcutSpec {
  /** `KeyboardEvent.code`: the key by its place, since Alt changes the letter it types */
  readonly code: string;
  readonly alt?: boolean;
  readonly shift?: boolean;
  readonly ctrl?: boolean;
  readonly meta?: boolean;
  /** Either of Ctrl and ⌘, whatever the system; `ctrl` and `meta` don't count then */
  readonly mod?: boolean;
}

export const DEFAULT_TOGGLE: ShortcutSpec = { code: "KeyD", alt: true, shift: true };
/** ⌘K, or Ctrl+K */
export const PALETTE_SHORTCUT: ShortcutSpec = { code: "KeyK", mod: true };

/** Exactly these modifiers */
export const matchesShortcut = (event: KeyboardEvent, { code, alt, shift, ctrl, meta, mod }: ShortcutSpec): boolean =>
  event.code === code &&
  event.altKey === !!alt &&
  event.shiftKey === !!shift &&
  (mod ? event.ctrlKey !== event.metaKey : event.ctrlKey === !!ctrl && event.metaKey === !!meta);

/** Whether keys typed there are text. Takes what `composedPath` starts with: `target` stops at a shadow host. */
export function isEditable(target: EventTarget | null | undefined): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || target.isContentEditable;
}

export const shortcutLabel = ({ code, alt, shift, ctrl, meta, mod }: ShortcutSpec): string =>
  [mod ? "Ctrl/⌘" : ctrl && "Ctrl", alt && "Alt", shift && "Shift", !mod && meta && "Meta", code.replace(/^(Key|Digit)/, "")]
    .filter(Boolean)
    .join("+");

export interface ShortcutController {
  /** A key that counts while the focus is in the shadow root. The last one bound to a key has it. */
  bind(spec: ShortcutSpec, run: () => void): () => void;
  /** The key that counts everywhere but in the page's text fields, in place of the last one; `false` for none */
  setToggle(spec: ShortcutSpec | false, run?: () => void): void;
  /**
   * What Escape closes while the focus is in the shadow root: the last one pushed and not yet popped. `base` puts it
   * under all the others, whenever it comes: the panel itself, below what is open in it.
   */
  pushEscape(close: () => void, options?: { readonly base?: boolean }): () => void;
  dispose(): void;
}

/** Listens from this call until `dispose` */
export function createShortcutController(shadowRoot: ShadowRoot): ShortcutController {
  interface Binding {
    readonly spec: ShortcutSpec;
    readonly run: () => void;
  }
  /** The newest first */
  let bindings: readonly Binding[] = [];
  let escapes: readonly { readonly close: () => void }[] = [];
  let toggle: Binding | null = null;

  const take = (event: KeyboardEvent): void => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const onOwnKey = (event: KeyboardEvent): void => {
    if (!shadowRoot.activeElement) return;
    if (event.isComposing) return;
    if (event.key === "Escape") {
      const top = escapes[escapes.length - 1];
      if (!top) return;
      take(event);
      // A key held down closes one thing, not all of them
      if (!event.repeat) top.close();
      return;
    }
    const bound = bindings.find(({ spec }) => matchesShortcut(event, spec));
    if (!bound) return;
    const { ctrl, meta, alt, mod } = bound.spec;
    // A plain key in a field is text
    if (!(ctrl || meta || alt || mod) && isEditable(event.composedPath()[0])) return;
    take(event);
    if (!event.repeat) bound.run();
  };
  const onToggleKey = (event: KeyboardEvent): void => {
    if (!toggle || event.isComposing || event.repeat || !matchesShortcut(event, toggle.spec) || isEditable(event.composedPath()[0])) return;
    event.preventDefault();
    toggle.run();
  };
  window.addEventListener("keydown", onOwnKey, true);
  window.addEventListener("keydown", onToggleKey, true);

  return {
    bind(spec, run) {
      const binding = { spec, run };
      bindings = [binding, ...bindings];
      return () => {
        bindings = bindings.filter((each) => each !== binding);
      };
    },
    setToggle(spec, run) {
      toggle = spec && run ? { spec, run } : null;
    },
    pushEscape(close, { base = false } = {}) {
      const entry = { close };
      escapes = base ? [entry, ...escapes] : [...escapes, entry];
      return () => {
        escapes = escapes.filter((each) => each !== entry);
      };
    },
    dispose() {
      window.removeEventListener("keydown", onOwnKey, true);
      window.removeEventListener("keydown", onToggleKey, true);
      bindings = [];
      escapes = [];
      toggle = null;
    },
  };
}
