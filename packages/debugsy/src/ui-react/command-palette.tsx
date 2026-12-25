/** Everything the panel can do, by name: ⌘K or Ctrl+K while the focus is in it, a few letters, Enter. */
import { type KeyboardEvent, type ReactElement, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PALETTE_SHORTCUT, type ShadowHost, type ShortcutSpec } from "../ui-dom";
import { useEscape, usePresence, useShortcut } from "./hooks";
import { POP_MS } from "./popover";

export interface CommandItem {
  readonly id: string;
  readonly label: string;
  /** The heading it is under */
  readonly group: string;
  /** Other words it is found by */
  readonly keywords?: readonly string[];
  /** Shown beside it. Binding it is up to whoever owns the key. */
  readonly shortcut?: string;
  run(): void;
}

export interface CommandPaletteProps {
  readonly host: ShadowHost;
  readonly items: readonly CommandItem[];
  readonly open: boolean;
  /** Default `Commands` */
  readonly label?: string;
  /** Default `Type a command` */
  readonly placeholder?: string;
  /** Opens and closes it while the focus is in the host. Default ⌘K or Ctrl+K; `false` for none */
  readonly shortcut?: ShortcutSpec | false;
  onOpenChange(open: boolean): void;
}

/** 0 is best; -1 where a word of the query is nowhere */
function rank({ label, group, keywords = [] }: CommandItem, words: readonly string[]): number {
  const name = label.toLowerCase();
  const all = [name, group.toLowerCase(), ...keywords.map((word) => word.toLowerCase())];
  if (!words.every((word) => all.some((text) => text.includes(word)))) return -1;
  if (name.startsWith(words[0]!)) return 0;
  return words.every((word) => name.includes(word)) ? 1 : 2;
}

/**
 * Those with every word of the query in their label, group or keywords, in any case. Best first: a label that starts
 * with it, then a label that has it. Those of a group stay together, where its best one is.
 */
export function filterCommands(items: readonly CommandItem[], query: string): readonly CommandItem[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found =
    words.length === 0
      ? items
      : items
          .map((item) => ({ item, at: rank(item, words) }))
          .filter(({ at }) => at >= 0)
          .sort((a, b) => a.at - b.at)
          .map(({ item }) => item);
  const groups = new Map<string, CommandItem[]>();
  for (const item of found) {
    const group = groups.get(item.group);
    if (group) group.push(item);
    else groups.set(item.group, [item]);
  }
  return [...groups.values()].flat();
}

export function CommandPalette(props: CommandPaletteProps): ReactElement | null {
  const { host, open, shortcut = PALETTE_SHORTCUT, onOpenChange } = props;
  const [shown, leaving] = usePresence(open, false, POP_MS);
  useShortcut(host, shortcut, () => onOpenChange(!open));
  return shown ? createPortal(<Palette {...props} leaving={leaving} />, host.portalRoot) : null;
}

function Palette(props: CommandPaletteProps & { readonly leaving: boolean }): ReactElement {
  const { host, items, label = "Commands", placeholder = "Type a command", leaving, onOpenChange } = props;
  const [query, setQuery] = useState("");
  const [wanted, setWanted] = useState(0);
  const found = useMemo(() => filterCommands(items, query), [items, query]);
  // The items may have become fewer
  const active = Math.min(wanted, found.length - 1);
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const cameFrom = useRef<Element | null>(null);
  const close = (): void => onOpenChange(false);
  useEscape(host, close, !leaving);

  // The focus goes to the field, and back to where it was unless a command has moved it on
  useLayoutEffect(() => {
    const { shadowRoot } = host;
    const isHere = !!box.current?.contains(shadowRoot.activeElement);
    if (!leaving) {
      if (!isHere) cameFrom.current = shadowRoot.activeElement;
      field.current?.focus({ preventScroll: true });
    } else if (isHere && cameFrom.current instanceof HTMLElement) cameFrom.current.focus({ preventScroll: true });
  }, [host, leaving]);
  useLayoutEffect(() => {
    box.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [active, found]);

  const run = (item: CommandItem | undefined): void => {
    if (!item || leaving) return;
    close();
    item.run();
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.nativeEvent.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step && found.length > 0) setWanted((active + step + found.length) % found.length);
    else if (event.key === "Enter") run(found[active]);
    // The field is all there is to focus here
    else if (event.key !== "Tab") return;
    event.preventDefault();
  };

  return (
    <div
      className="dbg-scrim"
      data-leaving={leaving || undefined}
      inert={leaving}
      onPointerDown={(event) => {
        if (event.target === event.currentTarget) close();
        // Any other press would take the focus from the field
        if (event.target !== field.current) event.preventDefault();
      }}
      onMouseDown={(event) => {
        if (event.target !== field.current) event.preventDefault();
      }}
    >
      <div ref={box} className="dbg-palette" role="dialog" aria-modal="true" aria-label={label}>
        <input
          ref={field}
          className="dbg-field"
          role="combobox"
          aria-label={label}
          aria-expanded="true"
          aria-controls={id}
          aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
          aria-autocomplete="list"
          autoComplete="off"
          spellCheck={false}
          placeholder={placeholder}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setWanted(0);
          }}
          onKeyDown={onKeyDown}
        />
        <div id={id} className="dbg-options dbg-scroll" role="listbox" aria-label={label}>
          {found.map((item, i) => (
            <div key={item.id} role="presentation">
              {item.group === found[i - 1]?.group ? null : (
                <div className="dbg-group" role="presentation">
                  {item.group}
                </div>
              )}
              <div
                id={`${id}-${i}`}
                className="dbg-option"
                role="option"
                aria-selected={i === active}
                // Not `enter`, which also comes when the list scrolls under a pointer at rest
                onPointerMove={() => setWanted(i)}
                onClick={() => run(item)}
              >
                {item.label}
                {item.shortcut ? <kbd>{item.shortcut}</kbd> : null}
              </div>
            </div>
          ))}
          {found.length === 0 ? <div className="dbg-group">No match</div> : null}
        </div>
      </div>
    </div>
  );
}
