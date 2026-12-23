import type { ReactElement, ReactNode } from "react";

interface KeyProps {
  readonly children: ReactNode;
  /** Its name, where the content is a sign */
  readonly label?: string;
  readonly title?: string;
  readonly pressed?: boolean;
  readonly expanded?: boolean;
  readonly disabled?: boolean;
  readonly className?: string;
  onClick(): void;
}

/** A button of the panel. Its size never depends on its state. */
export function Key({ children, label, title, pressed, expanded, disabled, className = "", onClick }: KeyProps): ReactElement {
  return (
    <button
      type="button"
      className={`dbg-key ${className}`}
      aria-label={label}
      title={title ?? label}
      aria-pressed={pressed}
      aria-expanded={expanded}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

interface SegmentedProps<T extends string> {
  readonly label: string;
  readonly options: readonly (readonly [value: T, text: ReactNode])[];
  readonly value: T;
  onChange(value: T): void;
}

export function Segmented<T extends string>({ label, options, value, onChange }: SegmentedProps<T>): ReactElement {
  return (
    <div className="dbg-segmented" role="group" aria-label={label}>
      {options.map(([option, text]) => (
        <Key key={option} pressed={option === value} onClick={() => onChange(option)}>
          {text}
        </Key>
      ))}
    </div>
  );
}

const ICONS = {
  pick: "M8 1v4M8 11v4M1 8h4M11 8h4M8 7.5v1",
  settings: "M2 4h7M13 4h1M2 12h1M7 12h7M11 2.5v3M5 10.5v3",
  fold: "M3 12h10",
  close: "M4 4l8 8M12 4l-8 8",
};

export function Icon({ name }: { readonly name: keyof typeof ICONS }): ReactElement {
  return (
    <svg className="dbg-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path d={ICONS[name]} />
    </svg>
  );
}
