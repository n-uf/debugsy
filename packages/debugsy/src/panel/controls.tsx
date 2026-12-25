/** The panel's words: the kit's, with a lamp, a line in the tray's display that says what each does, and its Help. */
import { type ComponentPropsWithRef, type MouseEvent, type ReactElement, type ReactNode, useEffect, useRef } from "react";
import { Word as KitWord } from "../ui-react/shell";
import type { DebugEvent } from "../kernel/types";
import { useModel } from "./hooks";
import type { HelpTopicId } from "./topics";

/** The colour of a level; debug and info have none */
export const toneOf = (level: DebugEvent["level"]): "ok" | "warn" | "err" | undefined =>
  level === "success" ? "ok" : level === "warn" ? "warn" : /^(error|critical)$/.test(level) ? "err" : undefined;

/** off: unlit. partial: half lit, some of a group on. busy: pulsing. Any other is a tone of the kit's. */
export type LampState = "off" | "partial" | "busy" | "led" | "warn" | "err" | "caution";

export const Lamp = ({ state }: { readonly state: LampState }): ReactElement => (
  <span className="dbg-lamp" data-tone={/partial|busy/.test(state) ? "led" : state === "off" ? undefined : state} data-state={state} aria-hidden="true" />
);

export interface WordProps extends Omit<ComponentPropsWithRef<"button">, "onClick"> {
  /** The current choice, or what is on: brighter, under an LED, or in an outline with `pill` */
  readonly on?: boolean | "mixed";
  readonly pill?: boolean;
  readonly tone?: "led" | "caution" | "warn";
  /** Its label changes: the length of the longest one, which it is always as wide as */
  readonly swaps?: number;
  /** A status lamp before the word */
  readonly lamp?: LampState;
  readonly before?: ReactNode;
  readonly after?: ReactNode;
  readonly label?: string;
  readonly expanded?: boolean;
  /** What it does, for the tray's display while the pointer or the focus is on it */
  readonly hint?: string;
  /** What the Help view tells of once this is clicked */
  readonly topic?: HelpTopicId;
  onClick?(event: MouseEvent<HTMLButtonElement>): void;
}

/** Its size never depends on its state */
export function Word(props: WordProps): ReactElement {
  const { on, pill, swaps, lamp, before, after, label, expanded, hint, topic, disabled, children, onClick, ...rest } = props;
  const model = useModel();
  const hinting = useRef(false);
  const tell = (now: boolean): void => {
    if (!hint || hinting.current === now) return;
    hinting.current = now;
    model.hover(now ? hint : null);
  };
  // The hint may change under a resting pointer, and a word that is disabled or taken away hears of no leaving
  useEffect(() => {
    if (!hinting.current) return;
    hinting.current = !!hint && !disabled;
    model.hover(hinting.current ? hint! : null);
  }, [hint, disabled, model]);
  useEffect(() => () => void (hinting.current && model.hover(null)), [model]);
  return (
    <KitWord
      {...rest}
      disabled={disabled}
      active={!!on}
      data-plain={!!(pill || lamp) || undefined}
      data-pill={pill}
      aria-label={label}
      aria-pressed={on}
      aria-expanded={expanded}
      onClick={(event) => {
        // What it did is told next, in the same place
        tell(false);
        if (topic) model.set({ lastControl: topic });
        onClick?.(event);
      }}
      onMouseEnter={() => tell(true)}
      onMouseLeave={() => tell(false)}
      // By the keyboard: after a press the pointer says it, and a focus put here by the panel has nothing to say
      onFocus={(event) => event.currentTarget.matches(":focus-visible") && tell(true)}
      onBlur={() => tell(false)}
    >
      {lamp ? <Lamp state={lamp} /> : null}
      {before}
      <span className="dbg-word-label" style={swaps ? { minWidth: `${(swaps * 1.1).toFixed(1)}ch` } : undefined}>
        {children}
      </span>
      {after}
    </KitWord>
  );
}

export const CloseWord = ({ label, onClick }: Pick<WordProps, "label" | "onClick">): ReactElement => (
  <Word label={label} title={label} onClick={onClick}>
    ✕
  </Word>
);

interface OneOfProps<T extends string | number> {
  readonly label: string;
  /** Each with its name, where that is another */
  readonly options: readonly (T | readonly [value: T, name: string])[];
  readonly value: unknown;
  readonly topic?: HelpTopicId;
  readonly children?: ReactNode;
  onChoose(value: T): void;
}

/** One choice of a few */
export const OneOf = <const T extends string | number>({ label, options, value, topic, children, onChoose }: OneOfProps<T>): ReactElement => (
  <div className="dbg-words" role="group" aria-label={label}>
    {children}
    {options.map((option) => {
      const [each, name] = (Array.isArray(option) ? option : [option, option]) as [T, ReactNode];
      return (
        <Word key={each} pill on={each === value} topic={topic} onClick={() => onChoose(each)}>
          {name}
        </Word>
      );
    })}
  </div>
);

/** A row of tiny LEDs: a level */
export const Segments = ({ lit }: { readonly lit: readonly boolean[] }): ReactElement => (
  <span className="dbg-segs" aria-hidden="true">
    {lit.map((on, i) => (
      <i key={i} data-on={on || undefined} />
    ))}
  </span>
);

interface NoticeProps {
  readonly children: ReactNode;
  readonly tone: "led" | "warn";
  /** Makes the whole line a button; not together with `actions` */
  onClick?(): void;
  /** Words at the end of the line */
  readonly actions?: ReactNode;
  readonly className?: string;
}

/** One line with a stripe in its tone at the left edge */
export function Notice({ children, tone, onClick, actions, className = "" }: NoticeProps): ReactElement {
  const Line = onClick ? "button" : "div";
  return (
    <Line type={onClick && "button"} className={`dbg-notice ${className}`} data-tone={tone} onClick={onClick}>
      <span className="dbg-notice-body">{children}</span>
      {actions}
    </Line>
  );
}

export const Block = ({ title, children }: { readonly title: string; readonly children: ReactNode }): ReactElement => (
  <section className="dbg-block" aria-label={title}>
    <h3 className="dbg-label">{title}</h3>
    {children}
  </section>
);

/** Names and what each is */
export const Facts = ({ of, label }: { readonly of: readonly (readonly [name: string, value: ReactNode])[]; readonly label?: string }): ReactElement => (
  <dl className="dbg-facts" aria-label={label}>
    {of.map(([name, value]) => (
      <div key={name}>
        <dt title={name}>{name}</dt>
        <dd>{value}</dd>
      </div>
    ))}
  </dl>
);
