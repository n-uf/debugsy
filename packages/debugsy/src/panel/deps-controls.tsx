/** What `useWhyRendered` logs, by hand: the words in the tray, and the strip that says what each choice does. */
import { Fragment, type ReactElement, type ReactNode, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { api } from "../core/global";
import type { DebugEvent } from "../core/types";
import { configureDeps, type DepsControlState, type DepsFilter, type DepsLevel, getDepsControl, subscribeDepsControl } from "../react/deps-control";
import { Word } from "./controls";
import { clockOf } from "./format";
import { useModel, useView } from "./hooks";
import type { PanelModel } from "./model";

const RENDERS = "perf:renders";

const useDepsControl = (): DepsControlState => useSyncExternalStore(subscribeDepsControl, getDepsControl);

interface Choice<T> {
  readonly value: T;
  readonly label: string;
  readonly hint: string;
  /** Under `debugsy.deps` in the console */
  readonly command: string;
}

const LEVELS: readonly Choice<DepsLevel>[] = [
  {
    value: "quiet",
    label: "Quiet",
    hint: "Warnings only: too many renders or mounts, and values that keep changing once the page has started up.",
    command: "quiet",
  },
  { value: "normal", label: "Normal", hint: "Every commit, with those close together on one line.", command: "normal" },
  { value: "verbose", label: "Verbose", hint: "Every commit on a line of its own.", command: "verbose" },
];

const FILTERS: readonly Choice<DepsFilter>[] = [
  { value: "all", label: "All", hint: "Every value that changed, and commits where none did.", command: "all" },
  { value: "functions-only", label: "Functions", hint: "Functions that were made anew.", command: "functionsOnly" },
  { value: "objects-only", label: "Objects", hint: "Objects, arrays, Maps and Sets.", command: "objectsOnly" },
  { value: "unstable-only", label: "Unstable", hint: "Values that changed three times in quick succession.", command: "unstableOnly" },
];

/** Whoever picks a level or a filter wants the lines: tracking goes on */
function choose(model: PanelModel, settings: { readonly level?: DepsLevel; readonly filter?: DepsFilter }, says: string): void {
  if (!api.isEnabled(RENDERS)) model.toggleModule(RENDERS, true);
  configureDeps(settings);
  model.note(says);
}

/** On or off, how much, and the word that opens the strip */
export function DepsControls(): ReactElement {
  const model = useModel();
  const { advanced } = useView();
  const { level } = useDepsControl();
  const isOn = api.isEnabled(RENDERS);
  const at = LEVELS.findIndex(({ value }) => value === level);
  const next = LEVELS[(at + 1) % LEVELS.length]!;
  return (
    <div className="dbg-grid" role="group" aria-label="Dependencies">
      <Word
        block
        lamp={isOn ? "on" : "off"}
        active={isOn}
        pressed={isOn}
        hint={`Log why components render (${RENDERS}, from useWhyRendered)`}
        topic="deps"
        onClick={() => {
          model.toggleModule(RENDERS, !isOn);
          model.note(`Dependency tracking ${isOn ? "off" : "on"}`);
        }}
      >
        Deps
      </Word>
      <Word
        block
        pill
        active={advanced}
        expanded={advanced}
        label="Adv: dependency settings"
        hint="Level, changes to log, what's logged, console commands"
        topic="deps"
        onClick={() => model.set({ advanced: !advanced })}
      >
        Adv
      </Word>
      <Word
        block
        segments={LEVELS.map((_, i) => i <= at)}
        swaps={7}
        label={`Level: ${LEVELS[at]?.label ?? level}`}
        hint={`Dependencies: ${LEVELS[at]?.hint ?? level} Click for ${next.label}`}
        topic="deps"
        onClick={() => choose(model, { level: next.value }, `Dependencies: ${next.label}`)}
      >
        {LEVELS[at]?.label ?? level}
      </Word>
    </div>
  );
}

const TALLIES = [
  ["render", "renders"],
  ["function", "functions"],
  ["object", "objects"],
  ["value", "values"],
  ["warning", "warnings"],
] as const;

/** What the lines of `perf:renders` tell of: commits, changes by type, and warnings */
function tallyOf(events: readonly DebugEvent[]): { readonly lines: number; readonly counts: readonly number[]; readonly lastTs: number | null } {
  const counts = [0, 0, 0, 0, 0];
  let lines = 0;
  let lastTs: number | null = null;
  const typeOf = (value: unknown): string | undefined =>
    typeof value === "object" && value !== null ? (value as { readonly $t: string }).$t : undefined;
  for (const event of events) {
    if (event.kind !== "render" || event.point !== RENDERS) continue;
    lines++;
    lastTs = event.ts;
    if (event.level === "warn") {
      counts[4]!++;
      continue;
    }
    counts[0]! += event.commits ?? 1;
    for (const { from, to, verdict } of event.changes ?? []) {
      const type = typeOf(to) ?? typeOf(from);
      if (verdict === "fn-recreated" || type === "function") counts[1]!++;
      else if (verdict === "equal-recreated" || /^(object|array|map|set)$/.test(type ?? "")) counts[2]!++;
      else counts[3]!++;
    }
  }
  return { lines, counts, lastTs };
}

const Group = ({ title, children }: { readonly title: string; readonly children: ReactNode }): ReactElement => (
  <div className="dbg-advanced-group" role="group" aria-label={title}>
    <span className="dbg-label">{title}</span>
    {children}
  </div>
);

interface ChoicesProps<T> {
  readonly choices: readonly Choice<T>[];
  readonly value: T;
  readonly note?: string;
  onChoose(choice: Choice<T>): void;
}

function Choices<T extends string>({ choices, value, note, onChoose }: ChoicesProps<T>): ReactElement {
  const chosen = choices.find((choice) => choice.value === value);
  return (
    <>
      <div className="dbg-advanced-words">
        {choices.map((choice) => (
          <Word key={choice.value} size="sm" pill active={choice === chosen} pressed={choice === chosen} topic="deps" onClick={() => onChoose(choice)}>
            {choice.label}
          </Word>
        ))}
      </div>
      <p className="dbg-advanced-hint">
        {chosen ? chosen.hint : `Set to "${value}" outside the panel. Pick one to change it.`}
        {note ? ` ${note}` : null}
      </p>
    </>
  );
}

function Logged({ events }: { readonly events: readonly DebugEvent[] }): ReactElement {
  const { lines, counts, lastTs } = useMemo(() => tallyOf(events), [events]);
  return (
    <>
      <span className="dbg-advanced-value">
        <span>
          {lines} {lines === 1 ? "line" : "lines"}
        </span>
        {TALLIES.map(([one, many], i) =>
          counts[i]! > 0 ? (
            // The line breaks between two of them, never inside one
            <Fragment key={one}>
              {" "}
              <span>
                · {counts[i]} {counts[i] === 1 ? one : many}
              </span>
            </Fragment>
          ) : null,
        )}
      </span>
      <p className="dbg-advanced-hint">
        {!api.isEnabled(RENDERS)
          ? "Nothing new is logged. Turn Deps on, or pick a level or a filter."
          : lastTs === null
            ? "From components that call useWhyRendered or useRenderTracker."
            : `Latest at ${clockOf(lastTs).slice(0, 8)}.`}
      </p>
    </>
  );
}

/** Above the tray, over the panel's whole width */
export function DepsStrip({ events, leaving }: { readonly events: readonly DebugEvent[]; readonly leaving: boolean }): ReactElement {
  const model = useModel();
  const { level, filter } = useDepsControl();
  const isOn = api.isEnabled(RENDERS);
  const isNarrow = filter === "functions-only" || filter === "objects-only";
  const commands = [
    isOn ? "off" : "on",
    ...LEVELS.filter(({ value }) => value === level).map(({ command }) => command),
    ...FILTERS.filter(({ value }) => value === filter).map(({ command }) => command),
  ].map((command) => `debugsy.deps.${command}()`);
  const strip = useRef<HTMLElement>(null);
  // Closed with the focus in it, by Esc say, it gives the focus back to its word: else the panel hears no more keys
  useLayoutEffect(() => {
    const element = strip.current;
    if (!leaving || !element) return;
    const root = element.getRootNode() as Document | ShadowRoot;
    if (element.contains(root.activeElement)) root.querySelector<HTMLElement>('[aria-label^="Adv:"]')?.focus();
  }, [leaving]);
  return (
    <section ref={strip} className="dbg-advanced" aria-label="Dependency settings" data-leaving={leaving || undefined} inert={leaving}>
      <div>
        <div className="dbg-advanced-grid">
          <Group title="Level">
            <Choices
              choices={LEVELS}
              value={level}
              onChoose={({ value, label }) => choose(model, { level: value }, `Dependencies: ${label}`)}
            />
          </Group>
          <Group title="Changes">
            <Choices
              choices={FILTERS}
              value={filter}
              note={level === "quiet" && isNarrow ? "Quiet leaves none but those that keep changing: pick Normal to see each." : undefined}
              onChoose={({ value, label }) => choose(model, { filter: value }, `Changes: ${label}`)}
            />
          </Group>
          <Group title="Logged">
            <Logged events={events} />
          </Group>
          <Group title="Console">
            {commands.map((command) => (
              <button
                key={command}
                type="button"
                className="dbg-advanced-code"
                title="Copy. The page needs installDebugsyCli() from @n-uf/debugsy/collectors."
                onClick={() => void model.copy(command, command)}
              >
                <code>{command}</code>
              </button>
            ))}
          </Group>
        </div>
      </div>
    </section>
  );
}
