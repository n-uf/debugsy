/** What the Help view tells of each control. `help-view.tsx` adds what each one is doing right now. */

export type HelpTopicId =
  | "overview"
  | "depth"
  | "copy"
  | "brief"
  | "trace"
  | "pause"
  | "mark"
  | "pick"
  | "highlight"
  | "health"
  | "modules"
  | "deps"
  | "clear"
  | "mode"
  | "stream"
  | "timeline"
  | "renders"
  | "errors"
  | "expandAll"
  | "find"
  | "tags"
  | "dock"
  | "height"
  | "theme"
  | "moduleNav"
  | "console"
  | "clickOutside"
  | "agentDrawer"
  | "copyFormat";

/** `Panel`: the card shown before any control was used */
export type HelpSurface = "Panel" | "Action Rail" | "Tray" | "Views" | "Settings";

export interface HelpTopic {
  readonly name: string;
  readonly surface: HelpSurface;
  readonly does: string;
  /** When it does nothing, or what to know before relying on it */
  readonly note: string;
  readonly related: readonly HelpTopicId[];
}

export const HELP_TOPICS: Readonly<Record<HelpTopicId, HelpTopic>> = {
  overview: {
    name: "Overview",
    surface: "Panel",
    does: "debugsy keeps one bounded, redacted log of what your app tells it, its renders and its errors. Use any control of the panel and this card explains it.",
    note: "A point that is off logs nothing: turn modules on in the tray. In production, values show as their type only.",
    related: ["modules", "stream", "health", "dock"],
  },
  depth: {
    name: "Depth",
    surface: "Action Rail",
    does: "Sets how deep a copy goes into each value. A click goes one step deeper, and after all back to str.",
    note: "It changes what Copy takes, not what is logged. Redacted values stay redacted at every depth.",
    related: ["copy", "copyFormat", "brief"],
  },
  copy: {
    name: "Copy",
    surface: "Action Rail",
    does: "Copies the visible log: first the 50 newest lines, then, pressed again, all of them.",
    note: "Disabled while no line is visible. It copies what the filters leave, at the chosen depth.",
    related: ["depth", "copyFormat", "find"],
  },
  brief: {
    name: "Brief",
    surface: "Action Rail",
    does: "Copies a Markdown brief (errors, renders, last lines) for a coding agent.",
    note: "Disabled while the log is empty. It only copies: nothing is sent anywhere.",
    related: ["copy", "errors", "agentDrawer"],
  },
  trace: {
    name: "Trace",
    surface: "Action Rail",
    does: "Saves the whole log as a .debugsy.json file. Import trace in Settings, or a drop on the panel, reads one back.",
    note: "Disabled while there is nothing to save. The filters don't apply: the file has every line, redacted.",
    related: ["copy", "health"],
  },
  pause: {
    name: "Pause",
    surface: "Action Rail",
    does: "Holds the view still so you can read; Resume goes back to the live log.",
    note: "Logging goes on while paused. New lines wait, and the tray counts them.",
    related: ["stream", "clear", "mark"],
  },
  mark: {
    name: "Mark",
    surface: "Action Rail",
    does: "Puts a numbered line into the log, to tell what came before from what came after.",
    note: "Says nothing was logged while logging is stopped. Marks stay when filters hide other lines.",
    related: ["pause", "find", "health"],
  },
  pick: {
    name: "Pick",
    surface: "Action Rail",
    does: "Click or tap an element of the page to see its React component, props and hooks.",
    note: "Development only. Esc cancels. The app never hears the press that picks.",
    related: ["highlight", "renders", "agentDrawer"],
  },
  highlight: {
    name: "Highlight",
    surface: "Action Rail",
    does: "Flashes the components tracked with { highlight: true } as they render.",
    note: "Development only. Silent where no component asks for it.",
    related: ["deps", "renders", "pick"],
  },
  health: {
    name: "Health",
    surface: "Action Rail",
    does: "Logs a snapshot of the page: memory, size, elements and what debugsy holds. The line itself says the counts.",
    note: "Says nothing was logged while system:health is off. The view goes on following the log.",
    related: ["mark", "trace", "stream"],
  },
  modules: {
    name: "Modules",
    surface: "Tray",
    does: "Click a module to turn all its points on or off. Hold it, or press ↑ or ↓, to open its points. Alt+click leaves only that one on.",
    note: "A lamp is lit when all points are on, half lit when some are. Alt+click again brings back what was on before.",
    related: ["moduleNav", "deps", "stream"],
  },
  deps: {
    name: "Deps",
    surface: "Tray",
    does: "Logs why components render, from useWhyRendered. Adv sets how much is logged and which changes.",
    note: "Silent until a component calls useWhyRendered or useRenderTracker.",
    related: ["renders", "highlight", "modules"],
  },
  clear: {
    name: "Clear",
    surface: "Tray",
    does: "Empties the log.",
    note: "While the view is held still, the first press empties the storage and a second one drops the snapshot.",
    related: ["pause", "stream"],
  },
  mode: {
    name: "Mode",
    surface: "Tray",
    does: "Expand opens the full log, Compact folds back to the tray, Close hides the panel.",
    note: "Alt+Shift+D steps between the tray and the full panel, and brings a closed panel back.",
    related: ["height", "clickOutside"],
  },
  stream: {
    name: "Stream",
    surface: "Views",
    does: "The log, newest first. A click on a row opens it; holding it, or C, copies it.",
    note: "Scrolling away from the newest line holds the view; scrolling back lets it run.",
    related: ["timeline", "find", "pause"],
  },
  timeline: {
    name: "Timeline",
    surface: "Views",
    does: "The stream on one clock: where each line fell, and how long a span took.",
    note: "The clock spans only the lines the filters leave.",
    related: ["stream", "find"],
  },
  renders: {
    name: "Renders",
    surface: "Views",
    does: "One row per tracked component: commits, avoidable and slow renders, and what changed.",
    note: "Empty until a component is tracked and perf:renders is on.",
    related: ["deps", "highlight", "errors"],
  },
  errors: {
    name: "Errors",
    surface: "Views",
    does: "Errors and warnings gathered by what they say, with stacks and what led to them.",
    note: "Its lamp turns red once the log holds one.",
    related: ["brief", "renders", "stream"],
  },
  expandAll: {
    name: "Expand all",
    surface: "Views",
    does: "Opens every row of the view on screen, or closes them all.",
    note: "Disabled where the view has no rows. Rows a filter hides stay as they were.",
    related: ["stream", "renders", "errors"],
  },
  find: {
    name: "Find",
    surface: "Views",
    does: "Filters the stream: point:, level:, tag:, kind:, -tag:, text or /pattern/. The .* key takes the whole text as a pattern.",
    note: "Press / to get there, and Esc to clear it. A bad pattern is left out and named in the tray.",
    related: ["tags", "stream", "copy"],
  },
  tags: {
    name: "Tags",
    surface: "Views",
    does: "Narrows the stream to lines with the chosen tags: all of them (AND) or any (OR).",
    note: "Tags appear once a line carries one. Rst lists the tags of the log as it is now.",
    related: ["find", "stream"],
  },
  dock: {
    name: "Dock",
    surface: "Settings",
    does: "Docks the panel to an edge of the window: Bottom, Right, Left or Top. On Right and Left the tray is a vertical rail and the log opens beside it.",
    note: "The size presets are Height on Bottom and Top, and Width on Right and Left. The choice is kept in development.",
    related: ["height", "theme", "moduleNav"],
  },
  height: {
    name: "Size",
    surface: "Settings",
    does: "Sets how high the log is on Bottom and Top, or how wide on Right and Left. Drag the panel's inner edge, or focus it and use the arrow keys.",
    note: "Never larger than the window leaves room for.",
    related: ["mode", "dock"],
  },
  theme: {
    name: "Theme",
    surface: "Settings",
    does: "Picks the panel's colours; system follows the operating system.",
    note: "A new theme prop from the app wins over the choice made here.",
    related: ["dock", "moduleNav"],
  },
  moduleNav: {
    name: "Module style",
    surface: "Settings",
    does: "How a module's points open: Capsule in place, Popover beside the module, Strip across the panel.",
    note: "All three share the same gestures. On Right and Left they all open as a popover beside the rail. The choice is kept in development.",
    related: ["modules", "dock"],
  },
  console: {
    name: "Console",
    surface: "Settings",
    does: "Repeats the log in the browser's console.",
    note: "Off by default, and remembered with the points.",
    related: ["copy", "trace"],
  },
  clickOutside: {
    name: "Click outside closes",
    surface: "Settings",
    does: "A press on the page closes the full panel.",
    note: "Only the full panel; the tray stays.",
    related: ["mode"],
  },
  agentDrawer: {
    name: "Agent details",
    surface: "Settings",
    does: "Shows what a coding agent may do here, its connection, watches and pairing code.",
    note: "Agents see nothing unless the app calls enableAgent(). Kill locks them out of this tab.",
    related: ["brief", "pick"],
  },
  copyFormat: {
    name: "Copy as",
    surface: "Settings",
    does: "ndjson copies one JSON line per event; json copies one indented array.",
    note: "It changes only what Copy takes.",
    related: ["copy", "depth"],
  },
};

export const HELP_GROUPS: readonly (readonly [title: string, topics: readonly HelpTopicId[]])[] = [
  ["Action Rail", ["depth", "copy", "brief", "trace", "pause", "mark", "pick", "highlight", "health"]],
  ["Tray: Modules & Deps", ["modules", "deps", "clear", "mode"]],
  ["Views & Filters", ["stream", "timeline", "renders", "errors", "expandAll", "find", "tags"]],
  ["Settings & Layout", ["dock", "height", "theme", "moduleNav", "console", "clickOutside", "agentDrawer", "copyFormat"]],
];
