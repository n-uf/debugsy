/** The tray's one display: what the pointer is on, else what just happened, else the newest events. */
import { type DOMAttributes, useCallback, useEffect, useMemo, useState } from "react";
import type { DebugEvent } from "../core/types";
import { newestOf } from "./newest";

export type ReadoutTone = "info" | "ok" | "warn" | "caution";

export type Readout =
  | { readonly kind: "hover"; readonly text: string }
  | { readonly kind: "notice"; readonly text: string; readonly tone: ReadoutTone; readonly progress?: number }
  /** At most two, the newest first */
  | { readonly kind: "live"; readonly events: readonly DebugEvent[] };

export interface NoticeOptions {
  /** Default `info` */
  readonly tone?: ReadoutTone;
  /** 0 to 100 */
  readonly progress?: number;
  /** Default the hook's `noticeMs`. `Infinity` stays until the next notice or `dismiss`. */
  readonly durationMs?: number;
}

export interface ReadoutControls {
  readonly readout: Readout;
  /** Null ends it. Call it again when the text changes under a resting pointer. */
  hover(text: string | null): void;
  /** For a control that explains itself, to pointer and keyboard alike */
  hoverProps(text: string): Required<Pick<DOMAttributes<Element>, "onPointerEnter" | "onPointerLeave" | "onFocus" | "onBlur">>;
  /** Replaces the last notice and starts the clock anew. Its time runs on under a hover. */
  notify(text: string, options?: NoticeOptions): void;
  dismiss(): void;
}

type Notice = Extract<Readout, { readonly kind: "notice" }> & { readonly ms: number };

export function useReadout(
  visibleEvents: readonly DebugEvent[],
  { noticeMs = 3000 }: { readonly noticeMs?: number } = {},
): ReadoutControls {
  const [hovered, hover] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  useEffect(() => {
    if (!notice || !Number.isFinite(notice.ms)) return;
    const timer = setTimeout(() => setNotice(null), notice.ms);
    return () => clearTimeout(timer);
  }, [notice]);

  const notify = useCallback<ReadoutControls["notify"]>(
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
  const hoverProps = useCallback<ReadoutControls["hoverProps"]>((text) => {
    const show = (): void => hover(text);
    // Another control may have taken over since: its text stays
    const hide = (): void => hover((current) => (current === text ? null : current));
    return { onPointerEnter: show, onPointerLeave: hide, onFocus: show, onBlur: hide };
  }, []);

  const readout = useMemo<Readout>(() => {
    if (hovered) return { kind: "hover", text: hovered };
    if (notice) {
      const { ms: _ms, ...shown } = notice;
      return shown;
    }
    return { kind: "live", events: [...newestOf(visibleEvents, 2)].sort((a, b) => b.seq - a.seq) };
  }, [hovered, notice, visibleEvents]);

  return { readout, hover, hoverProps, notify, dismiss };
}
