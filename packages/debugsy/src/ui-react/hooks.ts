/** How a devtools panel behaves, whatever it shows: over any items, and with nothing drawn. */
import {
  type DOMAttributes,
  type RefObject,
  type UIEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { isEditable, type ShadowHost, type ShortcutSpec } from "../ui-dom";

/** One function for good, which calls the last one given. For effects that must not start over when it changes. */
export function useLatest<A extends readonly unknown[]>(run: (...args: A) => void): (...args: A) => void {
  const latest = useRef(run);
  useLayoutEffect(() => {
    latest.current = run;
  });
  return useCallback((...args) => latest.current(...args), []);
}

/** What Escape closes while the focus is in the host, over whatever was open before. `base` puts it under everything. */
export function useEscape(host: ShadowHost, close: () => void, enabled = true, base = false): void {
  const run = useLatest(close);
  useLayoutEffect(() => (enabled ? host.shortcuts.pushEscape(run, { base }) : undefined), [host, run, enabled, base]);
}

/** A key that counts while the focus is in the host. Keep `spec` the same object from render to render. */
export function useShortcut(host: ShadowHost, spec: ShortcutSpec | false, run: () => void): void {
  const latest = useLatest(run);
  useLayoutEffect(() => (spec ? host.shortcuts.bind(spec, latest) : undefined), [host, spec, latest]);
}

export function useMedia(query: string): boolean {
  return useSyncExternalStore(
    useCallback(
      (onChange) => {
        const list = window.matchMedia(query);
        list.addEventListener("change", onChange);
        return () => list.removeEventListener("change", onChange);
      },
      [query],
    ),
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/**
 * Holds on to what is going away until its animation is over. Returns what to show and whether it is leaving; `empty`
 * has nothing to leave.
 */
export function usePresence<T>(value: T, empty: T, ms: number): readonly [shown: T, leaving: boolean] {
  const still = useMedia("(prefers-reduced-motion: reduce)");
  const [shown, setShown] = useState(value);
  if (shown === empty && value !== empty) setShown(value);
  useEffect(() => {
    if (shown === value) return;
    const timer = setTimeout(() => setShown(value), still ? 0 : ms);
    return () => clearTimeout(timer);
  }, [shown, value, still, ms]);
  return [shown, shown !== value];
}

/** The last `count` items to come in, in the order they are given: a list may run either way */
const newestOf = <T>(items: readonly T[], count: number, newestFirst: boolean): readonly T[] =>
  newestFirst ? items.slice(0, count) : items.slice(Math.max(0, items.length - count));

/** 0: nothing copied yet, 1: the newest are, 2: all are */
export type CopyState = 0 | 1 | 2;

export interface CopyProgressionOptions {
  /** How many the first press takes. Default 50 */
  readonly partialCount?: number;
  /** Back to 0 this long after the last press. Default 3000; 0 never goes back by itself */
  readonly resetMs?: number;
  /** Whether the items come newest first. Default false */
  readonly newestFirst?: boolean;
}

export interface CopyProgression<T> {
  readonly state: CopyState;
  /** For an LED that fills */
  readonly progress: 0 | 50 | 100;
  /** What the next press does. Its length varies: give the key a fixed width (`swaps`). */
  readonly nextLabel: string;
  /** `detail` is how they are copied, such as a depth */
  hoverText(count: number, detail?: string): string;
  /** What the next press takes. Nothing at 2, where a press only starts over */
  selectItems(items: readonly T[]): readonly T[];
  /** Call it once the copy has succeeded */
  advance(): void;
  reset(): void;
}

const PROGRESS = [0, 50, 100] as const;

/** Copying with one key that takes the newest items, then all of them */
export function useCopyProgression<T>(options: CopyProgressionOptions = {}): CopyProgression<T> {
  const { partialCount = 50, resetMs = 3000, newestFirst = false } = options;
  const [state, setState] = useState<CopyState>(0);
  // Bound to the state, so a copy that ends after the panel is gone starts no timer
  useEffect(() => {
    if (state === 0 || resetMs <= 0) return;
    const timer = setTimeout(() => setState(0), resetMs);
    return () => clearTimeout(timer);
  }, [state, resetMs]);
  const advance = useCallback(() => setState((old) => ((old + 1) % 3) as CopyState), []);
  const reset = useCallback(() => setState(0), []);

  return useMemo(
    () => ({
      state,
      progress: PROGRESS[state],
      nextLabel: [`Copy ${partialCount}`, "Copy all", "Copied"][state]!,
      hoverText(count, detail) {
        const how = detail ? ` (${detail})` : "";
        if (state === 2) return "Copied everything. Click to start over";
        if (count === 0) return "Nothing to copy";
        return state === 0
          ? `Copy the ${Math.min(count, partialCount)} newest of ${count}${how}`
          : `Click again to copy all ${count}${how}`;
      },
      selectItems: (items) => (state === 0 ? newestOf(items, partialCount, newestFirst) : state === 1 ? items : []),
      advance,
      reset,
    }),
    [state, partialCount, newestFirst, advance, reset],
  );
}

export type LongPressHandlers = Required<
  Pick<
    DOMAttributes<HTMLElement>,
    "onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel" | "onPointerLeave" | "onClickCapture" | "onKeyDown"
  >
>;

/** A finger is never quite still; past this it scrolls or selects */
const MAX_MOVE_PX = 6;

/**
 * Handlers for one row. The click that ends a hold is swallowed, so the row doesn't open as well. On the keyboard it
 * is `c` on the row itself.
 */
export function useLongPress(onTrigger: () => void, { holdMs = 500 }: { readonly holdMs?: number } = {}): LongPressHandlers {
  const trigger = useRef(onTrigger);
  useEffect(() => {
    trigger.current = onTrigger;
  }, [onTrigger]);
  const press = useRef<{ readonly timer: ReturnType<typeof setTimeout>; readonly x: number; readonly y: number } | null>(null);
  const held = useRef(false);

  const cancel = useCallback((): void => {
    if (press.current) clearTimeout(press.current.timer);
    press.current = null;
  }, []);
  useEffect(() => cancel, [cancel]);

  return useMemo(
    () => ({
      onPointerDown(event) {
        cancel();
        held.current = false;
        // A second finger makes it another gesture
        if (event.button !== 0 || !event.isPrimary) return;
        const timer = setTimeout(() => {
          press.current = null;
          held.current = true;
          trigger.current();
        }, holdMs);
        press.current = { timer, x: event.clientX, y: event.clientY };
      },
      onPointerMove(event) {
        const from = press.current;
        if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) > MAX_MOVE_PX) cancel();
      },
      onPointerUp: cancel,
      onPointerCancel: cancel,
      onPointerLeave: cancel,
      onClickCapture(event) {
        // A click from the keyboard has no `detail`
        if (!held.current || event.detail === 0) return;
        held.current = false;
        event.preventDefault();
        event.stopPropagation();
      },
      onKeyDown(event) {
        if (event.key !== "c" || event.ctrlKey || event.metaKey || event.altKey) return;
        // Keys on a control inside the row are that control's
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) trigger.current();
      },
    }),
    [cancel, holdMs],
  );
}

export type ReadoutTone = "info" | "ok" | "warn" | "caution";

export type Readout<T> =
  | { readonly kind: "hover"; readonly text: string }
  | { readonly kind: "notice"; readonly text: string; readonly tone: ReadoutTone; readonly progress?: number }
  /** The newest first */
  | { readonly kind: "live"; readonly items: readonly T[] };

export interface ReadoutOptions {
  /** How long a notice stays. Default 3000 */
  readonly noticeMs?: number;
  /** How many of the newest items it shows. Default 2 */
  readonly count?: number;
  /** Whether the items come newest first. Default false */
  readonly newestFirst?: boolean;
}

export interface NoticeOptions {
  /** Default `info` */
  readonly tone?: ReadoutTone;
  /** 0 to 100 */
  readonly progress?: number;
  /** Default the hook's `noticeMs`. `Infinity` stays until the next notice or `dismiss`. */
  readonly durationMs?: number;
}

export interface ReadoutControls<T> {
  readonly readout: Readout<T>;
  /** Null ends it. Call it again when the text changes under a resting pointer. */
  hover(text: string | null): void;
  /** For a control that explains itself, to pointer and keyboard alike */
  hoverProps(text: string): Required<Pick<DOMAttributes<Element>, "onPointerEnter" | "onPointerLeave" | "onFocus" | "onBlur">>;
  /** Replaces the last notice and starts the clock anew. Its time runs on under a hover. */
  notify(text: string, options?: NoticeOptions): void;
  dismiss(): void;
}

type Notice = Extract<Readout<never>, { readonly kind: "notice" }> & { readonly ms: number };

/** A tray's one display: what the pointer is on, else what just happened, else the newest items */
export function useReadout<T>(
  items: readonly T[],
  { noticeMs = 3000, count = 2, newestFirst = false }: ReadoutOptions = {},
): ReadoutControls<T> {
  const [hovered, hover] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  useEffect(() => {
    if (!notice || !Number.isFinite(notice.ms)) return;
    const timer = setTimeout(() => setNotice(null), notice.ms);
    return () => clearTimeout(timer);
  }, [notice]);

  const notify = useCallback<ReadoutControls<T>["notify"]>(
    (text, { tone = "info", progress, durationMs = noticeMs } = {}) =>
      setNotice({
        kind: "notice",
        text,
        tone,
        ...(progress !== undefined && { progress: Math.min(100, Math.max(0, progress)) }),
        ms: durationMs,
      }),
    [noticeMs],
  );
  const dismiss = useCallback(() => setNotice(null), []);
  const hoverProps = useCallback<ReadoutControls<T>["hoverProps"]>((text) => {
    const show = (): void => hover(text);
    // Another control may have taken over since: its text stays
    const hide = (): void => hover((current) => (current === text ? null : current));
    return { onPointerEnter: show, onPointerLeave: hide, onFocus: show, onBlur: hide };
  }, []);

  const readout = useMemo<Readout<T>>(() => {
    if (hovered) return { kind: "hover", text: hovered };
    if (notice) {
      const { ms: _ms, ...shown } = notice;
      return shown;
    }
    const newest = newestOf(items, count, newestFirst);
    return { kind: "live", items: newestFirst ? newest : [...newest].reverse() };
  }, [hovered, notice, items, count, newestFirst]);

  return { readout, hover, hoverProps, notify, dismiss };
}

export interface ScrollFollowingOptions<T> {
  /** The element that scrolls */
  readonly containerRef: RefObject<HTMLElement | null>;
  /** What it shows now, a new value each time it changes: a list, or the state one is in */
  readonly live: T;
  /** Whether the newest item is at the top. Default false */
  readonly newestFirst?: boolean;
  /** Paused by hand: the panel holds a snapshot of its own, and scrolling changes nothing */
  readonly isPaused?: boolean;
  /** Default 24 */
  readonly itemHeight?: number;
  /** How far from the newest item still counts as following. Default three rows */
  readonly thresholdPx?: number;
}

export interface ScrollFollowing<T> {
  readonly isFollowing: boolean;
  /** `live` as it was when the reader scrolled away; null while following */
  readonly snapshot: T | null;
  onScroll(event: Pick<UIEvent<HTMLElement>, "currentTarget">): void;
  /** Drops the snapshot and goes to the newest item */
  returnToFollowing(): void;
  /** The reader is reading here: the list isn't kept at its newest end, and freezes once it has grown past them */
  unpin(): void;
}

/**
 * Scrolling away from the newest items freezes the list for reading; scrolling back lets it run. While it follows, the
 * list is kept at its newest end, except after a small scroll within the threshold: a busy list would otherwise pull
 * the reader back at every item, before they could get away.
 */
export function useScrollFollowing<T>(options: ScrollFollowingOptions<T>): ScrollFollowing<T> {
  const { containerRef, live, newestFirst = false, isPaused = false, itemHeight = 24, thresholdPx = itemHeight * 3 } = options;
  // In a box, since `live` may itself be null
  const [frozen, setFrozen] = useState<{ readonly live: T } | null>(null);
  const pinned = useRef(true);

  const distance = useCallback(
    (list: HTMLElement): number => (newestFirst ? list.scrollTop : list.scrollHeight - list.clientHeight - list.scrollTop),
    [newestFirst],
  );
  const toNewest = useCallback((): void => {
    const list = containerRef.current;
    if (!list) return;
    const before = list.scrollTop;
    // A smooth scroll would pass through places that count as scrolled away
    list.scrollTo({ top: newestFirst ? 0 : list.scrollHeight, behavior: "instant" });
    // The browser's own event comes a frame later, and a list that makes only the rows in sight would be empty for it
    if (list.scrollTop !== before) list.dispatchEvent(new Event("scroll"));
  }, [containerRef, newestFirst]);

  // Before the browser paints, so new items never show at the wrong place first
  useLayoutEffect(() => {
    const list = containerRef.current;
    if (!list || isPaused || frozen) return;
    if (pinned.current) toNewest();
    // Not scrolled any further, but the list has grown away from here
    else if (distance(list) > thresholdPx) setFrozen({ live });
  }, [containerRef, live, isPaused, frozen, toNewest, distance, thresholdPx]);

  const onScroll = useCallback<ScrollFollowing<T>["onScroll"]>(
    ({ currentTarget }) => {
      if (isPaused) return;
      const from = distance(currentTarget);
      const away = from > thresholdPx;
      pinned.current = from <= 1 || (frozen !== null && !away);
      setFrozen((old) => (away ? (old ?? { live }) : null));
    },
    [isPaused, distance, thresholdPx, frozen, live],
  );

  const returnToFollowing = useCallback((): void => {
    pinned.current = true;
    setFrozen(null);
    toNewest();
  }, [toNewest]);
  const unpin = useCallback((): void => {
    pinned.current = false;
  }, []);

  return { isFollowing: frozen === null, snapshot: frozen ? frozen.live : null, onScroll, returnToFollowing, unpin };
}

export interface SmartClearOptions {
  readonly isPaused: boolean;
  /** False while scrolled away from the newest items */
  readonly isFollowing: boolean;
  /** Empties the list itself. A frozen snapshot on screen has to survive it. */
  onClearStorage(): void;
  /** Lets go of every frozen snapshot, paused or scrolled away, and follows the list again */
  onResume(): void;
  /** How long the second press is waited for. Default 3000 */
  readonly resetMs?: number;
}

/** What a press did, for the readout */
export type ClearStep = "cleared" | "kept-snapshot" | "resumed";

export interface SmartClear {
  handleClear(): ClearStep;
  /** The list is empty and the snapshot still shows: the next press drops that too */
  readonly confirming: boolean;
}

/**
 * Clear in one press on a live list. Where a snapshot shows, the first press empties the list behind it and the second
 * one drops the snapshot, so what is being read never goes by surprise.
 */
export function useSmartClear(options: SmartClearOptions): SmartClear {
  const { isPaused, isFollowing, onClearStorage, onResume, resetMs = 3000 } = options;
  const live = isFollowing && !isPaused;
  const [confirming, setConfirming] = useState(false);
  // Resumed some other way: there is no snapshot left to ask about
  if (confirming && live) setConfirming(false);

  useEffect(() => {
    if (!confirming) return;
    const timer = setTimeout(() => setConfirming(false), resetMs);
    return () => clearTimeout(timer);
  }, [confirming, resetMs]);

  const handleClear = useCallback((): ClearStep => {
    if (confirming) {
      setConfirming(false);
      onResume();
      return "resumed";
    }
    onClearStorage();
    if (live) return "cleared";
    setConfirming(true);
    return "kept-snapshot";
  }, [confirming, live, onClearStorage, onResume]);

  return { handleClear, confirming };
}

/**
 * Calls `onClose` for a press anywhere but in these elements, the shadow roots in them included. Heard on the window
 * on the way down, ahead of any handler of the page's, and by `composedPath`: outside a shadow root an event's
 * `target` is only the host.
 */
export function useClickOutside(
  inside: RefObject<Element | null> | readonly RefObject<Element | null>[],
  onClose: (event: PointerEvent) => void,
  enabled = true,
): void {
  const onPress = useLatest((event: PointerEvent) => {
    const elements = ("current" in inside ? [inside] : inside).map((ref) => ref.current);
    const path = event.composedPath();
    // With nothing on the page yet, no press is outside it
    if (elements.some(Boolean) && !elements.some((element) => element && path.includes(element))) onClose(event);
  });
  useEffect(() => {
    if (!enabled) return;
    window.addEventListener("pointerdown", onPress, true);
    return () => window.removeEventListener("pointerdown", onPress, true);
  }, [onPress, enabled]);
}

/** By the letter, or by the key's place where the layout has no Latin letters */
const isSelectAll = ({ key, code, ctrlKey, metaKey, altKey, shiftKey }: KeyboardEvent): boolean =>
  (ctrlKey || metaKey) && !altKey && !shiftKey && (/^[a-z]$/i.test(key) ? key.toLowerCase() === "a" : code === "KeyA");

/** `ShadowRoot.getSelection` is Chromium's; elsewhere the window's selection reaches into a shadow root */
function selectionIn(root: Node): Selection | null {
  const own = (root as Partial<Pick<Document, "getSelection">>).getSelection;
  return typeof own === "function" ? own.call(root as Document) : window.getSelection();
}

/**
 * Cmd/Ctrl+A anywhere in the panel selects what the container holds, and nothing of the page. In a text field it stays
 * the field's. Outside a shadow root only the container itself counts. A press that focuses nothing (any button, in
 * Safari) leaves the key to the body: then it goes by where that press was, until the focus goes elsewhere.
 */
export function useLogsSelection(containerRef: RefObject<HTMLElement | null>, enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    let pressedHere = false;
    const isHere = (container: HTMLElement, event: Event): boolean => {
      const root = container.getRootNode();
      return event.composedPath().includes(root === document ? container : root);
    };
    const onPointerDown = (event: PointerEvent): void => {
      pressedHere = !!containerRef.current && isHere(containerRef.current, event);
    };
    const onFocusIn = (event: FocusEvent): void => {
      if (!containerRef.current || !isHere(containerRef.current, event)) pressedHere = false;
    };
    const onBlur = (): void => {
      pressedHere = false;
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      const container = containerRef.current;
      if (!container || !isSelectAll(event)) return;
      const target = event.composedPath()[0];
      const unfocused = target === document.body || target === document.documentElement;
      if (!(isHere(container, event) || (unfocused && pressedHere)) || isEditable(target)) return;
      event.preventDefault();
      event.stopPropagation();
      selectionIn(container.getRootNode())?.setBaseAndExtent(container, 0, container, container.childNodes.length);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("focusin", onFocusIn, true);
    window.addEventListener("blur", onBlur);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("focusin", onFocusIn, true);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [containerRef, enabled]);
}
