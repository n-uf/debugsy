/** Copying: one key that takes the newest events, then all of them; and a press and hold that takes one row. */
import { type DOMAttributes, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DebugEvent } from "../core/types";
import type { DepthSetting } from "./depth-prune";
import { newestOf } from "./newest";

/** 0: nothing copied yet, 1: the newest are, 2: all are */
export type CopyState = 0 | 1 | 2;

export interface CopyProgressionOptions {
  /** How many the first press takes. Default 50 */
  readonly partialCount?: number;
  /** Back to 0 this long after the last press. Default 3000; 0 never goes back by itself */
  readonly resetMs?: number;
}

export interface CopyProgression {
  readonly state: CopyState;
  /** For the key's LED fill */
  readonly progress: 0 | 50 | 100;
  /** What the next press does. Its length varies: give the key a fixed width. */
  readonly nextLabel: string;
  hoverText(count: number, depth: DepthSetting): string;
  /** What the next press takes from the filtered events. Nothing at 2, where a press only starts over */
  selectLogs(events: readonly DebugEvent[]): readonly DebugEvent[];
  /** Call it once the copy has succeeded */
  advance(): void;
  reset(): void;
}

const PROGRESS = [0, 50, 100] as const;

export function useCopyProgression({ partialCount = 50, resetMs = 3000 }: CopyProgressionOptions = {}): CopyProgression {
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
      hoverText(count, depth) {
        if (state === 2) return "Copied everything. Click to start over";
        if (count === 0) return "Nothing to copy";
        return state === 0
          ? `Copy the ${Math.min(count, partialCount)} newest of ${count} (depth: ${depth})`
          : `Click again to copy all ${count} (depth: ${depth})`;
      },
      selectLogs: (events) => (state === 0 ? newestOf(events, partialCount) : state === 1 ? events : []),
      advance,
      reset,
    }),
    [state, partialCount, advance, reset],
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
 * is `c` on the row itself, the list's own key for copying.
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
