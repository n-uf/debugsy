/** The panel's frame: the resize edge, and the sidebar's titled blocks. Styled by `styles/window.ts`. */
import { Fragment, type ReactElement, type ReactNode, useRef } from "react";

interface WindowEdgeProps {
  /** The log's height now, and the most it may have */
  readonly height: number;
  readonly maxHeight: number;
  readonly resizing: boolean;
  onResize(height: number): void;
  onResizing(on: boolean): void;
}

/** The top edge: drag it, or focus it and use the arrow keys (±20px, ±100px with Shift), to resize the panel */
export function WindowEdge({ height, maxHeight, resizing, onResize, onResizing }: WindowEdgeProps): ReactElement {
  const start = useRef<{ readonly y: number; readonly height: number } | null>(null);
  const resize = (next: number): void => onResize(Math.round(Math.max(0, Math.min(maxHeight, next))));
  const stop = (): void => {
    if (!start.current) return;
    start.current = null;
    onResizing(false);
  };
  return (
    <div
      className="dbg-edge"
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize panel"
      aria-valuenow={height}
      aria-valuemin={0}
      aria-valuemax={maxHeight}
      title="Drag to resize"
      tabIndex={0}
      data-active={resizing || undefined}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        // Every move until the release comes here, wherever the pointer goes: the app hears of none
        event.currentTarget.setPointerCapture(event.pointerId);
        start.current = { y: event.clientY, height };
        onResizing(true);
      }}
      onPointerMove={(event) => {
        if (start.current) resize(start.current.height + start.current.y - event.clientY);
      }}
      onPointerUp={stop}
      onLostPointerCapture={stop}
      onKeyDown={(event) => {
        const step = event.shiftKey ? 100 : 20;
        const delta = event.key === "ArrowUp" ? step : event.key === "ArrowDown" ? -step : 0;
        if (delta === 0) return;
        event.preventDefault();
        resize(height + delta);
      }}
    />
  );
}

interface SidebarSectionProps {
  readonly title: string;
  /** Words at the right end of the title's line */
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}

/** A titled block of the sidebar, divided from the next by a hairline */
export const SidebarSection = ({ title, actions, children }: SidebarSectionProps): ReactElement => (
  <section className="dbg-section" aria-label={title}>
    {actions ? (
      <header className="dbg-section-head">
        <h2 className="dbg-section-title">{title}</h2>
        {actions}
      </header>
    ) : (
      <h2 className="dbg-section-title">{title}</h2>
    )}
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
