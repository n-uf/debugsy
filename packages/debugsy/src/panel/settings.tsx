/** The settings' blocks, in the drawer that the views' bar opens. */
import { type ReactElement, type ReactNode, useRef } from "react";
import { api } from "../core/global";
import { Word } from "./controls";
import { useModel, useView } from "./hooks";
import { isVertical } from "./model";
import { MODULE_NAV_STYLES, PANEL_EDGES } from "./prefs";
import { importTrace } from "./replay";
import { shortcutLabel } from "./shortcuts";
import type { HelpTopicId } from "./topics";
import type { DebugsyTheme, ShortcutSpec } from "./types";
import { useLogControls } from "./use-log";
import { Section, ShortcutList, StatList } from "./window";

const THEMES: readonly DebugsyTheme[] = ["dark", "light", "system", "surface", "paper", "contrast"];
const HEIGHTS = [200, 400, 600] as const;
const WIDTHS = [360, 440, 560] as const;

export const titled = (name: string): string => `${name.charAt(0).toUpperCase()}${name.slice(1)}`;

const isMac = (): boolean => /mac|iphone|ipad/i.test(navigator.platform);

const keysOf = (spec: ShortcutSpec): string => {
  const label = shortcutLabel(spec);
  if (!isMac()) return label;
  return label.replace("Ctrl+", "⌃").replace("Alt+", "⌥").replace("Shift+", "⇧").replace("Meta+", "⌘");
};

interface SwitchProps {
  readonly on: boolean;
  readonly children: string;
  readonly hint: string;
  readonly topic: HelpTopicId;
  onChange(on: boolean): void;
}

const Switch = ({ on, children, hint, topic, onChange }: SwitchProps): ReactElement => (
  <Word size="sm" lamp={on ? "on" : "off"} active={on} pressed={on} hint={hint} topic={topic} onClick={() => onChange(!on)}>
    {children}
  </Word>
);

/** One choice of a few, under its name */
const Choice = ({ name, label, children }: { readonly name: string; readonly label: string; readonly children: ReactNode }): ReactElement => (
  <div className="dbg-choice" role="group" aria-label={label}>
    <span className="dbg-label">{name}</span>
    <div className="dbg-presets">{children}</div>
  </div>
);

interface SettingsProps {
  readonly points: number;
  /** The log's height or width now, and the most it may have */
  readonly size: number;
  readonly maxSize: number;
}

/** The way to open a trace file without dragging it: the keyboard's, and a screen reader's */
function ImportTrace(): ReactElement {
  const model = useModel();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Word size="sm" pill hint="Open a .debugsy.json file to read it here" topic="trace" onClick={() => input.current?.click()}>
        Import trace
      </Word>
      <input
        ref={input}
        type="file"
        hidden
        accept=".json,application/json"
        aria-label="Trace file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          // So that the same file can be picked again
          event.target.value = "";
          if (file) void importTrace(model, file);
        }}
      />
    </>
  );
}

export function SettingsSections({ points, size, maxSize }: SettingsProps): ReactElement {
  const model = useModel();
  const { theme, copyFormat, live, drawer, closesOutside, shortcut, moduleNav, edge } = useView();
  const { events, liveEvents } = useLogControls();
  const total = live.events.length;
  const vertical = isVertical(edge);
  const axis = vertical ? "Width" : "Height";
  const setSize = (next: number): void => model.set(vertical ? { width: next } : { height: next });
  return (
    <>
      <Section title="Info">
        <StatList
          items={[
            { label: "Total", value: total },
            { label: "Filtered", value: liveEvents.length, tone: liveEvents.length === total ? undefined : "led" },
            // What is on screen: another number than the live log's while it is held still
            { label: "Active", value: events.length, tone: events.length === liveEvents.length ? undefined : "warn" },
            { label: "Points", value: points, tone: "led" },
            { label: axis, value: `${size}px` },
          ]}
        />
      </Section>
      <Section title={axis}>
        <div className="dbg-presets">
          {(vertical ? WIDTHS : HEIGHTS).map((preset) => (
            <Word key={preset} size="sm" pill active={size === preset} pressed={size === preset} topic="height" onClick={() => setSize(preset)}>
              {preset}
            </Word>
          ))}
          <Word size="sm" pill active={size === maxSize} pressed={size === maxSize} topic="height" onClick={() => setSize(maxSize)}>
            Max
          </Word>
        </div>
      </Section>
      <Section title="Theme">
        <div className="dbg-presets">
          {THEMES.map((name) => (
            <Word key={name} size="sm" pill active={theme === name} pressed={theme === name} topic="theme" onClick={() => model.setTheme(name)}>
              {name}
            </Word>
          ))}
        </div>
        <Choice name="Modules" label="Module style">
          {MODULE_NAV_STYLES.map((style) => (
            <Word
              key={style}
              size="sm"
              pill
              active={moduleNav === style}
              pressed={moduleNav === style}
              topic="moduleNav"
              onClick={() => model.setModuleNav(style)}
            >
              {titled(style)}
            </Word>
          ))}
        </Choice>
        <Choice name="Dock" label="Panel dock">
          {PANEL_EDGES.map((option) => (
            <Word key={option} size="sm" pill active={edge === option} pressed={edge === option} topic="dock" onClick={() => model.setEdge(option)}>
              {titled(option)}
            </Word>
          ))}
        </Choice>
      </Section>
      <Section title="Shortcuts">
        <ShortcutList
          items={[
            ...(shortcut ? [[keysOf(shortcut), "Cycle"] as const] : []),
            ["/", "Find"],
            ["C", "Copy the row, as a long press"],
            [isMac() ? "⌘A" : "Ctrl+A", "Select the rows"],
            ["Esc", "Clear the text, then close"],
          ]}
        />
      </Section>
      <Section title="Settings">
        <div className="dbg-settings">
          <Switch
            on={live.console === true}
            hint="Repeat the log in the browser's console"
            topic="console"
            onChange={(on) => {
              api.setConsole(on);
              model.refresh();
              model.note(`Console: ${on ? "on" : "off"}`);
            }}
          >
            Console
          </Switch>
          <Switch
            on={closesOutside}
            hint="A press on the page closes the full panel"
            topic="clickOutside"
            onChange={(on) => {
              model.set({ closesOutside: on });
              model.note(`Click outside: ${on ? "on" : "off"}`);
            }}
          >
            Click outside closes
          </Switch>
          <Switch
            on={drawer === "agent"}
            hint="The agent's connection, permission and pairing code"
            topic="agentDrawer"
            onChange={(on) => model.set({ drawer: on ? "agent" : null })}
          >
            Agent details
          </Switch>
          <ImportTrace />
          <div className="dbg-presets" role="group" aria-label="Copy as">
            <span className="dbg-label" style={{ padding: "2px 4px" }}>
              Copy as
            </span>
            {(["ndjson", "json"] as const).map((format) => (
              <Word
                key={format}
                size="sm"
                pill
                active={copyFormat === format}
                pressed={copyFormat === format}
                topic="copyFormat"
                onClick={() => model.set({ copyFormat: format })}
              >
                {format}
              </Word>
            ))}
          </div>
        </div>
      </Section>
    </>
  );
}
