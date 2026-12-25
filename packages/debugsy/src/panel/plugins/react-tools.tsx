/**
 * What is about the page's React, in development: the words that say how much `useWhyRendered` logs, the element picker
 * with the component it finds, and the render highlight.
 */
import { Fragment, type ReactElement, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { configureDeps, type DepsControlState, type DepsFilter, type DepsLevel, getDepsControl, subscribeDepsControl } from "../../inspect/deps-control";
import { revealsValues } from "../../kernel/env";
import type { DebugEvent } from "../../kernel/types";
import { inspectFiberComponent } from "../../react/fiber";
import { highlightRenders, isHighlightOn, subscribeHighlight } from "../../react/highlight";
import { usePresence } from "../../ui-react/hooks";
import { Popover } from "../../ui-react/popover";
import { copy } from "../actions";
import { handToAgent } from "../agent-view";
import { Block, OneOf, Segments, Word } from "../controls";
import { inspectionPacket } from "../copy";
import { counted, timeOf } from "../format";
import { useModel, useView } from "../hooks";
import type { PanelModel } from "../model";
import { inspectElement, startPicker } from "../picker";
import { isOn, isVertical, switchPoints } from "../points";
import { DebugValueTree, VALUES_CSS } from "../value-tree";

const RENDERS = "perf:renders";

const useDepsControl = (): DepsControlState => useSyncExternalStore(subscribeDepsControl, getDepsControl);

/** `command` is under `debugsy.deps` in the console */
type Option<T> = readonly [value: T, label: string, command: string, hint: string];

const LEVELS: readonly Option<DepsLevel>[] = [
  ["quiet", "Quiet", "quiet", "Warnings only: too many renders or mounts, and values that keep changing once the page has started up."],
  ["normal", "Normal", "normal", "Every commit, with those close together on one line."],
  ["verbose", "Verbose", "verbose", "Every commit on a line of its own."],
];

const FILTERS: readonly Option<DepsFilter>[] = [
  ["all", "All", "all", "Every value that changed, and commits where none did."],
  ["functions-only", "Functions", "functionsOnly", "Functions that were made anew."],
  ["objects-only", "Objects", "objectsOnly", "Objects, arrays, Maps and Sets."],
  ["unstable-only", "Unstable", "unstableOnly", "Values that changed three times in quick succession."],
];

/** Whoever picks a level or a filter wants the lines: tracking goes on */
function choose(model: PanelModel, settings: { readonly level?: DepsLevel; readonly filter?: DepsFilter }, says: string): void {
  if (!isOn(RENDERS)) switchPoints(model, RENDERS, true);
  configureDeps(settings);
  model.note(says);
}

// =============================================================================
// In the tray
// =============================================================================

/** While it's on, the page's next click chooses an element. Escape gives it up, wherever the focus is. */
function usePicker(): void {
  const model = useModel();
  const { picking } = useView();
  useEffect(() => {
    if (!picking) return;
    const { element: host, shadowRoot: shadow } = model.host;
    const stop = startPicker({
      host,
      shadow,
      onPick(element) {
        model.set({ picking: false, picked: inspectElement(element), drawer: "picked" });
        handToAgent(element);
      },
    });
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || event.isComposing) return;
      // This one was for the panel: a dialog of the app's stays open
      event.preventDefault();
      event.stopImmediatePropagation();
      model.set({ picking: false });
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      stop();
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [model, picking]);
}

/** On or off, how much, and the word that opens the settings */
function DepsControls(): ReactElement {
  const model = useModel();
  const { advanced } = useView();
  const { level } = useDepsControl();
  usePicker();
  const on = isOn(RENDERS);
  const at = LEVELS.findIndex(([value]) => value === level);
  const [, now = level, , hint = level] = LEVELS[at] ?? [];
  const [next, nextName] = LEVELS[(at + 1) % LEVELS.length]!;
  return (
    <div className="dbg-set dbg-deps" role="group" aria-label="Dependencies">
      <Word
        lamp={on ? "led" : "off"}
        on={on}
        hint={`Log why components render (${RENDERS}, from useWhyRendered)`}
        topic="deps"
        onClick={() => {
          switchPoints(model, RENDERS, !on);
          model.note(`Dependency tracking ${on ? "off" : "on"}`);
        }}
      >
        Deps
      </Word>
      <Word
        pill
        on={advanced}
        expanded={advanced}
        label="Adv: dependency settings"
        hint="Level, changes to log, what's logged, console commands"
        topic="deps"
        onClick={() => model.set({ advanced: !advanced })}
      >
        Adv
      </Word>
      <Word
        before={<Segments lit={LEVELS.map((_, i) => i <= at)} />}
        swaps={7}
        label={`Level: ${now}`}
        hint={`Dependencies: ${hint} Click for ${nextName}`}
        topic="deps"
        onClick={() => choose(model, { level: next }, `Dependencies: ${nextName}`)}
      >
        {now}
      </Word>
    </div>
  );
}

const TALLIES = ["render", "function", "object", "value", "warning"] as const;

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
    <div>{children}</div>
  </div>
);

interface OptionsProps<T> {
  readonly title: string;
  readonly options: readonly Option<T>[];
  readonly value: T;
  readonly note?: string;
  onChoose(value: T, label: string): void;
}

function Options<T extends string>({ title, options, value, note, onChoose }: OptionsProps<T>): ReactElement {
  const chosen = options.find(([each]) => each === value);
  return (
    <Group title={title}>
      <OneOf
        label={title}
        options={options.map(([each, label]) => [each, label] as const)}
        value={value}
        topic="deps"
        onChoose={(next) => onChoose(next, options.find(([each]) => each === next)![1])}
      />
      <p className="dbg-faint">
        {chosen ? chosen[3] : `Set to "${value}" outside the panel. Pick one to change it.`}
        {note ? ` ${note}` : null}
      </p>
    </Group>
  );
}

function Logged(): ReactElement {
  const { live } = useView();
  const { lines, counts, lastTs } = useMemo(() => tallyOf(live.events), [live]);
  return (
    <Group title="Logged">
      <p className="dbg-advanced-value">
        {counted(lines, "line")}
        {TALLIES.map((one, i) =>
          // The line breaks between two of them, never inside one
          counts[i]! > 0 ? (
            <Fragment key={one}>
              {" "}
              <span>· {counted(counts[i]!, one)}</span>
            </Fragment>
          ) : null,
        )}
      </p>
      <p className="dbg-faint">
        {!isOn(RENDERS)
          ? "Nothing new is logged. Turn Deps on, or pick a level or a filter."
          : lastTs === null
            ? "From components that call useWhyRendered or useRenderTracker."
            : `Latest at ${timeOf(lastTs)}.`}
      </p>
    </Group>
  );
}

function Settings(): ReactElement {
  const model = useModel();
  const { level, filter } = useDepsControl();
  const isNarrow = filter === "functions-only" || filter === "objects-only";
  const chosen = [...LEVELS.filter(([value]) => value === level), ...FILTERS.filter(([value]) => value === filter)];
  const commands = [isOn(RENDERS) ? "off" : "on", ...chosen.map(([, , command]) => command)].map((command) => `debugsy.deps.${command}()`);
  return (
    <div className="dbg-advanced-grid">
      <Options title="Level" options={LEVELS} value={level} onChoose={(next, label) => choose(model, { level: next }, `Dependencies: ${label}`)} />
      <Options
        title="Changes"
        options={FILTERS}
        value={filter}
        note={level === "quiet" && isNarrow ? "Quiet leaves none but those that keep changing: pick Normal to see each." : undefined}
        onChoose={(next, label) => choose(model, { filter: next }, `Changes: ${label}`)}
      />
      <Logged />
      <Group title="Console">
        {commands.map((command) => (
          <button
            key={command}
            type="button"
            className="dbg-advanced-code"
            title="Copy. The page needs installDebugsyCli() from @n-uf/debugsy/collectors."
            onClick={() => void copy(model, command, command)}
          >
            {command}
          </button>
        ))}
      </Group>
    </div>
  );
}

/** Above the tray over the panel's whole width, or beside the rail */
function DepsSettings(): ReactElement | null {
  const model = useModel();
  const { host } = model;
  const { shadowRoot } = host;
  const { advanced, edge } = useView();
  const [shown, leaving] = usePresence(advanced, false, 180);
  const strip = useRef<HTMLElement>(null);
  const anchor = useMemo(
    () => Object.defineProperty({ current: null }, "current", { get: () => shadowRoot.querySelector<HTMLElement>('[aria-label^="Adv:"]') }),
    [shadowRoot],
  );
  // Closed with the focus in it, by Esc say, it gives the focus back to its word: else the panel hears no more keys
  useLayoutEffect(() => {
    if (leaving && strip.current?.contains(shadowRoot.activeElement)) (anchor.current as HTMLElement | null)?.focus();
  }, [shadowRoot, anchor, leaving]);
  const title = "Dependency settings";
  if (isVertical(edge)) {
    return (
      <Popover host={host} anchorRef={anchor} open={advanced} side={edge === "right" ? "left" : "right"} label={title} onClose={() => model.set({ advanced: false })}>
        <div className="dbg-advanced">
          <Settings />
        </div>
      </Popover>
    );
  }
  if (!shown) return null;
  return (
    <section ref={strip} className="dbg-fold dbg-advanced" aria-label={title} data-leaving={leaving || undefined} inert={leaving}>
      <div>
        <Settings />
      </div>
    </section>
  );
}

// =============================================================================
// Beside the log, and what was picked
// =============================================================================

function RailWords(): ReactElement | null {
  const model = useModel();
  const { picking } = useView();
  const isFlashing = useSyncExternalStore(subscribeHighlight, isHighlightOn);
  // Where no bundler has said that this is a live site
  if (!revealsValues()) return null;
  return (
    <>
      <Word
        on={picking}
        label="Pick an element on the page"
        hint="Pick an element on the page and see its component"
        topic="pick"
        onClick={() => model.set({ picking: !picking })}
      >
        Pick
      </Word>
      <Word
        on={isFlashing}
        hint="Flash the components tracked with { highlight: true } as they render"
        topic="highlight"
        onClick={() => {
          highlightRenders(!isFlashing);
          model.note(`Render highlight ${isFlashing ? "off" : "on"}`);
        }}
      >
        Highlight
      </Word>
    </>
  );
}

function Picked(): ReactElement | null {
  const model = useModel();
  const { picked } = useView();
  if (!picked) return null;
  const { label, inspection } = picked;
  /** Outermost first */
  const parents = [...(inspection?.parents ?? [])].reverse();
  return (
    <>
      <p className="dbg-full">{label}</p>
      {inspection ? (
        <>
          <Block title="Component">
            <ul className="dbg-tree">
              {parents.map((name, i) => (
                <li key={i} style={{ paddingLeft: i * 8 }}>
                  <Word
                    label={`Inspect ${name}`}
                    hint={`Show ${name} instead: the first one on the page`}
                    onClick={() => {
                      const found = inspectFiberComponent(name);
                      if (found) model.set({ picked: { label: `<${name}>`, inspection: found } });
                      else model.note(`${name} is no longer on the page`, { tone: "warn" });
                    }}
                  >
                    {name}
                  </Word>
                </li>
              ))}
              <li style={{ paddingLeft: parents.length * 8 + 6 }}>
                <b>{inspection.name}</b>
                {inspection.key === null ? null : <span className="dbg-faint"> key {inspection.key}</span>}
              </li>
            </ul>
          </Block>
          <Block title="Props">
            <DebugValueTree value={inspection.props} defaultOpen />
          </Block>
          {inspection.hooks.length > 0 ? (
            <Block title="Hooks">
              {inspection.hooks.map((hook, i) => (
                <DebugValueTree key={i} name={String(i)} value={hook} />
              ))}
            </Block>
          ) : null}
          {inspection.contexts.length > 0 ? (
            <Block title="Contexts">
              {inspection.contexts.map(({ name, value }, i) => (
                <DebugValueTree key={i} name={name} value={value} />
              ))}
            </Block>
          ) : null}
        </>
      ) : (
        <p className="dbg-faint">No React component found for it.</p>
      )}
      <div className="dbg-words">
        <Word tone="led" onClick={() => void copy(model, inspectionPacket(label, inspection), "for the agent")}>
          Copy for Agent
        </Word>
      </div>
    </>
  );
}

export const views = { deps: DepsControls, settings: DepsSettings, rail: RailWords, picked: Picked };

export const css =
  VALUES_CSS +
  // Without the line where the tray is so narrow that it starts a row
  "@media(width>=720px){[data-axis=y] .dbg-deps{padding-left:10px;border-left:1px solid var(--ui-line)}}" +
  "[data-axis=x] .dbg-deps{padding-top:6px;border-top:1px solid var(--ui-line)}" +
  ".dbg-advanced{max-height:40vh}" +
  ".dbg-popover .dbg-advanced{max-height:none}" +
  ".dbg-advanced-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:1px;font-size:11px;line-height:1.35;background:var(--ui-line)}" +
  ".dbg-advanced-group{display:grid;grid-template-columns:64px minmax(0,1fr);gap:8px;padding:7px 10px;background:var(--ui-bg)}" +
  ".dbg-advanced-group>.dbg-label{line-height:22px}" +
  ".dbg-advanced-value{font-family:var(--mono);line-height:22px}" +
  ".dbg-advanced-value>span{white-space:nowrap;color:var(--ui-dim)}" +
  ".dbg-advanced-code{display:block;max-width:100%;padding:0 4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border-radius:2px;font:11px/18px var(--mono);cursor:pointer;transition:.12s}" +
  ".dbg-advanced-code:hover{color:var(--ui-accent);background:var(--ui-hover)}" +
  ".dbg-tree .dbg-word{text-transform:none}" +
  // Over the page itself, whatever its colours
  ".dbg-outline{position:absolute;left:0;top:0;border:1px solid #fff;outline:2px solid #0a6478;pointer-events:none}" +
  ".dbg-outline[hidden]{display:none}" +
  ".dbg-outline>span{position:absolute;left:-3px;bottom:100%;margin-bottom:3px;padding:1px 6px;font:600 11px/16px ui-monospace,Menlo,Consolas,monospace;white-space:nowrap;color:#fff;background:#0a6478}" +
  ".dbg-outline-low>span{bottom:auto;top:2px;left:2px}";
