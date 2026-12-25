/** kavun's controls: lamps, engraved words, meters and notices. Commands are words, so each reads as what it does. */
import { type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactElement, type ReactNode, type Ref, useEffect, useRef } from "react";
import { useModel } from "./hooks";
import type { HelpTopicId } from "./topics";

/** off: unlit. on: lit. partial: half lit, some of a group on. busy: pulsing. warn: amber. error: red. alert: caution. */
export type LampState = "off" | "on" | "partial" | "busy" | "warn" | "error" | "alert";

export const Lamp = ({ state }: { readonly state: LampState }): ReactElement => (
  <span className="dbg-lamp" data-state={state} aria-hidden="true" />
);

/** A row of tiny LEDs: a level */
export const Segments = ({ lit }: { readonly lit: readonly boolean[] }): ReactElement => (
  <span className="dbg-segs" aria-hidden="true">
    {lit.map((on, i) => (
      <i key={i} data-on={on || undefined} />
    ))}
  </span>
);

interface MeterProps {
  /** 0 to 100 */
  readonly value: number;
  readonly label: string;
  readonly tone?: string;
}

/** A glowing bar, 3px high */
export const Meter = ({ value, label, tone }: MeterProps): ReactElement => (
  <span className="dbg-meter" data-tone={tone} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}>
    <i style={{ width: `${value}%` }} />
  </span>
);

/** Hairline between groups of words */
export const WordDivider = (): ReactElement => <span className="dbg-divider" aria-hidden="true" />;

interface WordProps {
  readonly children: ReactNode;
  onClick(event: MouseEvent<HTMLButtonElement>): void;
  /** Current choice: brighter, with an LED mark (or an outline with `pill`) */
  readonly active?: boolean;
  /** Shows the active state as a caution-pink outline */
  readonly pill?: boolean;
  readonly tone?: "led" | "caution" | "warn";
  readonly size?: "sm";
  /** Fills its cell, in a grid or a column */
  readonly block?: boolean;
  readonly align?: "center";
  readonly disabled?: boolean;
  /** Its label changes: the length of the longest one, which it is always as wide as */
  readonly swaps?: number;
  /** A status lamp before the word */
  readonly lamp?: LampState;
  /** A status lamp after the word, beside the mark */
  readonly endLamp?: LampState;
  /** LEDs before the word */
  readonly segments?: readonly boolean[];
  /** 0 to 100: an LED fill along the bottom edge */
  readonly progress?: number;
  readonly title?: string;
  readonly label?: string;
  readonly pressed?: boolean | "mixed";
  readonly expanded?: boolean;
  /** What it does, for the tray's readout while the pointer or the focus is on it */
  readonly hint?: string;
  /** What the Help view tells of once this is clicked */
  readonly topic?: HelpTopicId;
  /** The module it stands for */
  readonly module?: string;
  /** Given, it is a word to hold down: true while it is, which fills its bottom edge */
  readonly holding?: boolean;
  readonly ref?: Ref<HTMLButtonElement>;
  onKeyDown?(event: KeyboardEvent<HTMLButtonElement>): void;
  onContextMenu?(event: MouseEvent<HTMLButtonElement>): void;
  onPointerDown?(event: PointerEvent<HTMLButtonElement>): void;
  /** The press ended (`pointerup`), was cancelled, or left the word. A finger leaves it after every press. */
  onPointerEnd?(event: PointerEvent<HTMLButtonElement>): void;
}

/** A button of the panel. Its size never depends on its state. */
export function Word(props: WordProps): ReactElement {
  const { children, onClick, active, pill, tone, size, block, align, disabled, swaps, lamp, endLamp, segments, progress, title, label } = props;
  const { hint, pressed, expanded, ref, onPointerDown, onPointerEnd, topic, module, holding, onKeyDown, onContextMenu } = props;
  const { hover, touchControl } = useModel();
  const hinting = useRef(false);
  const tell = (on: boolean): void => {
    if (!hint || hinting.current === on) return;
    hinting.current = on;
    hover(on ? hint : null);
  };
  // The hint may change under a resting pointer, and a word that is disabled hears of no leaving
  useEffect(() => {
    if (!hinting.current) return;
    hinting.current = !!hint && !disabled;
    hover(hinting.current ? hint! : null);
  }, [hint, disabled, hover]);
  // A word taken away under the pointer hears of no leaving
  useEffect(
    () => () => {
      if (hinting.current) hover(null);
      hinting.current = false;
    },
    [hover],
  );
  return (
    <button
      ref={ref}
      type="button"
      className="dbg-word"
      data-active={active || undefined}
      data-pill={pill || undefined}
      data-tone={tone}
      data-size={size}
      data-block={block || undefined}
      data-align={align}
      disabled={disabled}
      title={title}
      aria-label={label}
      aria-pressed={pressed}
      aria-expanded={expanded}
      data-dbg-module={module}
      onClick={(event) => {
        // What it did is told next, in the same place
        tell(false);
        if (topic) touchControl(topic);
        onClick(event);
      }}
      onKeyDown={onKeyDown}
      onContextMenu={onContextMenu}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerEnd}
      onPointerCancel={onPointerEnd}
      onPointerLeave={onPointerEnd}
      onMouseEnter={() => tell(true)}
      onMouseLeave={() => tell(false)}
      // By the keyboard: after a press the pointer says it, and a focus put here by the panel has nothing to say
      onFocus={(event) => event.currentTarget.matches(":focus-visible") && tell(true)}
      onBlur={() => tell(false)}
    >
      {lamp ? <Lamp state={lamp} /> : null}
      {segments ? <Segments lit={segments} /> : null}
      <span className="dbg-word-label" style={swaps ? { minWidth: `${(swaps * 1.1).toFixed(1)}ch` } : undefined}>
        {children}
      </span>
      {endLamp ? <Lamp state={endLamp} /> : null}
      {active && !pill && !lamp ? <span className="dbg-mark" aria-hidden="true" /> : null}
      {progress === undefined ? null : <span className="dbg-fill" style={{ width: `${progress}%` }} aria-hidden="true" />}
      {holding === undefined ? null : <span className="dbg-charge" data-on={holding || undefined} aria-hidden="true" />}
    </button>
  );
}

interface NoticeProps {
  readonly children: ReactNode;
  readonly tone: "info" | "warn" | "caution";
  /** Makes the whole line a button; not together with `actions` */
  onClick?(): void;
  /** Words at the end of the line */
  readonly actions?: ReactNode;
  readonly className?: string;
}

/** One line with a stripe in its tone at the left edge */
export function Notice({ children, tone, onClick, actions, className }: NoticeProps): ReactElement {
  const name = `dbg-notice${className ? ` ${className}` : ""}`;
  const body = <span className="dbg-notice-body">{children}</span>;
  return onClick ? (
    <button type="button" className={name} data-tone={tone} onClick={onClick}>
      {body}
    </button>
  ) : (
    <div className={name} data-tone={tone}>
      {body}
      {actions ? <span className="dbg-notice-actions">{actions}</span> : null}
    </div>
  );
}

interface KeyProps {
  readonly children: ReactNode;
  /** Its name, where the content is a sign */
  readonly label?: string;
  readonly title?: string;
  readonly disabled?: boolean;
  readonly className?: string;
  onClick(): void;
}

/** A framed button, for the drawer and the views */
export function Key({ children, label, title, disabled, className = "", onClick }: KeyProps): ReactElement {
  return (
    <button type="button" className={`dbg-key ${className}`} aria-label={label} title={title ?? label} disabled={disabled} onClick={onClick}>
      {children}
    </button>
  );
}

export const CloseIcon = (): ReactElement => (
  <svg className="dbg-icon" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
    <path d="M4 4l8 8M12 4l-8 8" />
  </svg>
);
