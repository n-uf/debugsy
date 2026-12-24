/** The panel's frame: the resize edge, and the settings' titled blocks. Styled by `styles/window.ts`. */
import { Fragment, type ReactElement, type ReactNode, useRef } from "react";
import { isVertical } from "./model";
import type { DebugsyPanelEdge } from "./types";

/** The way into the page from each edge: where a drag or an arrow key makes the panel larger */
const INWARD: Readonly<Record<DebugsyPanelEdge, { readonly x: number; readonly y: number; readonly more: string; readonly less: string }>> = {
  bottom: { x: 0, y: -1, more: "ArrowUp", less: "ArrowDown" },
  top: { x: 0, y: 1, more: "ArrowDown", less: "ArrowUp" },
  right: { x: -1, y: 0, more: "ArrowLeft", less: "ArrowRight" },
  left: { x: 1, y: 0, more: "ArrowRight", less: "ArrowLeft" },
};

interface WindowEdgeProps {
  /** The edge of the window the panel is docked to */
  readonly edge: DebugsyPanelEdge;
  /** The log's height or width now, and the most it may have */
  readonly size: number;
  readonly maxSize: number;
  readonly resizing: boolean;
  onResize(size: number): void;
  onResizing(on: boolean): void;
}

/**
 * The panel's inner edge: drag it, or focus it and use the arrow keys (±20px, ±100px with Shift), to resize the panel.
 * Into the page is larger.
 */
export function WindowEdge({ edge, size, maxSize, resizing, onResize, onResizing }: WindowEdgeProps): ReactElement {
  const start = useRef<{ readonly x: number; readonly y: number; readonly size: number } | null>(null);
  const inward = INWARD[edge];
  const resize = (next: number): void => onResize(Math.round(Math.max(0, Math.min(maxSize, next))));
  const stop = (): void => {
    if (!start.current) return;
    start.current = null;
    onResizing(false);
  };
  return (
    <div
      className="dbg-edge"
      role="separator"
      aria-orientation={isVertical(edge) ? "vertical" : "horizontal"}
      aria-label="Resize panel"
      aria-valuenow={size}
      aria-valuemin={0}
      aria-valuemax={maxSize}
      title="Drag to resize"
      tabIndex={0}
      data-active={resizing || undefined}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        // Every move until the release comes here, wherever the pointer goes: the app hears of none
        event.currentTarget.setPointerCapture(event.pointerId);
        start.current = { x: event.clientX, y: event.clientY, size };
        onResizing(true);
      }}
      onPointerMove={(event) => {
        const from = start.current;
        if (from) resize(from.size + (event.clientX - from.x) * inward.x + (event.clientY - from.y) * inward.y);
      }}
      onPointerUp={stop}
      onLostPointerCapture={stop}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 100 : 20;
        const delta = event.key === inward.more ? step : event.key === inward.less ? -step : 0;
        if (delta === 0) return;
        event.preventDefault();
        resize(size + delta);
      }}
    />
  );
}

interface SectionProps {
  readonly title: string;
  readonly children: ReactNode;
}

/** A titled block of the settings, divided from the next by a hairline */
export const Section = ({ title, children }: SectionProps): ReactElement => (
  <section className="dbg-section" aria-label={title}>
    <h2 className="dbg-section-title">{title}</h2>
    {children}
  </section>
);

interface StatItem {
  readonly label: string;
  readonly value: ReactNode;
  readonly tone?: "led" | "warn";
}

/** Label and value pairs in two aligned columns, tabular numerals */
export const StatList = ({ items }: { readonly items: readonly StatItem[] }): ReactElement => (
  <div className="dbg-stats">
    {items.map(({ label, value, tone }) => (
      <Fragment key={label}>
        <span className="dbg-stat-label">{label}</span>
        <span className="dbg-stat-value" data-tone={tone}>
          {value}
        </span>
      </Fragment>
    ))}
  </div>
);

/** Keycaps and what they do */
export const ShortcutList = ({ items }: { readonly items: readonly (readonly [keys: string, does: string])[] }): ReactElement => (
  <div className="dbg-shortcuts">
    {items.map(([keys, does]) => (
      <Fragment key={keys}>
        <kbd className="dbg-keycap">{keys}</kbd>
        <span>{does}</span>
      </Fragment>
    ))}
  </div>
);
