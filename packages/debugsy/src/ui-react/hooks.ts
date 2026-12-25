/** How a devtools panel opens, closes and hears its keys. How a list in it behaves is in `./log-hooks`. */
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ShadowHost, ShortcutSpec } from "../ui-dom";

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
