/** What the Help view tells of each control. `./plugins/settings-help` adds what each one is doing right now. */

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

/** `note`: when it does nothing, or what to know before relying on it */
export type HelpTopic = readonly [name: string, surface: HelpSurface, does: string, note: string, related: readonly HelpTopicId[]];

const RAIL = "Action Rail";
const TRAY = "Tray";
const VIEWS = "Views";
const SETTINGS = "Settings";

export const HELP_TOPICS: Readonly<Record<HelpTopicId, HelpTopic>> = {
  overview: ["Overview", "Panel",
    "debugsy keeps one bounded, redacted log of what your app tells it, its renders and its errors. Use any control of the panel and this card explains it.",
    "A point that is off logs nothing: turn modules on in the tray. In production, values show as their type only.",
    ["modules", "stream", "health", "dock"]],
  depth: ["Depth", RAIL,
    "Sets how deep a copy goes into each value. A click goes one step deeper, and after all back to str.",
    "It changes what Copy takes, not what is logged. Redacted values stay redacted at every depth.",
    ["copy", "copyFormat", "brief"]],
  copy: ["Copy", RAIL,
    "Copies the visible log: first the 50 newest lines, then, pressed again, all of them.",
    "Disabled while no line is visible. It copies what the filters leave, at the chosen depth.",
    ["depth", "copyFormat", "find"]],
  brief: ["Brief", RAIL,
    "Copies a Markdown brief (errors, renders, last lines) for a coding agent.",
    "Disabled while the log is empty. It only copies: nothing is sent anywhere.",
    ["copy", "errors", "agentDrawer"]],
  trace: ["Trace", RAIL,
    "Saves the whole log as a .debugsy.json file. Import trace in Settings, or a drop on the panel, reads one back.",
    "Disabled while there is nothing to save. The filters don't apply: the file has every line, redacted.",
    ["copy", "health"]],
  pause: ["Pause", RAIL,
    "Holds the view still so you can read; Resume goes back to the live log.",
    "Logging goes on while paused. New lines wait, and the tray counts them.",
    ["stream", "clear", "mark"]],
  mark: ["Mark", RAIL,
    "Puts a line into the log, to tell what came before from what came after. Diff says what happened between two of them.",
    "Nothing is logged while logging is stopped. Marks stay when filters hide other lines.",
    ["pause", "find", "health"]],
  pick: ["Pick", RAIL,
    "Click or tap an element of the page to see its React component, props and hooks.",
    "Development only. Esc cancels. The app never hears the press that picks.",
    ["highlight", "renders", "agentDrawer"]],
  highlight: ["Highlight", RAIL,
    "Flashes the components tracked with { highlight: true } as they render.",
    "Development only. Silent where no component asks for it.",
    ["deps", "renders", "pick"]],
  health: ["Health", RAIL,
    "Logs a snapshot of the page: memory, size, elements and what debugsy holds. The Health view shows the same and logs nothing.",
    "Nothing is logged while system:health is off. The view goes on following the log.",
    ["mark", "trace", "stream"]],
  modules: ["Modules", TRAY,
    "Click a module to turn all its points on or off. Hold it, or press ↑ or ↓, to open its points. Alt+click leaves only that one on.",
    "A lamp is lit when all points are on, half lit when some are. Alt+click again brings back what was on before.",
    ["moduleNav", "deps", "stream"]],
  deps: ["Deps", TRAY,
    "Logs why components render, from useWhyRendered. Adv sets how much is logged and which changes.",
    "Development only. Silent until a component calls useWhyRendered or useRenderTracker.",
    ["renders", "highlight", "modules"]],
  clear: ["Clear", TRAY,
    "Empties the log.",
    "While the view is held still, the first press empties the storage and a second one drops the snapshot.",
    ["pause", "stream"]],
  mode: ["Mode", TRAY,
    "Expand opens the full log, Compact folds back to the tray, Close hides the panel.",
    "Alt+Shift+D steps between the tray and the full panel, and brings a closed panel back.",
    ["height", "clickOutside"]],
  stream: ["Stream", VIEWS,
    "The log, newest first. A click on a row opens it; holding it, or C, copies it.",
    "Scrolling away from the newest line holds the view; scrolling back lets it run.",
    ["timeline", "find", "pause"]],
  timeline: ["Timeline", VIEWS,
    "The stream on one clock: where each line fell, and how long a span took.",
    "The clock spans only the lines the filters leave.",
    ["stream", "find"]],
  renders: ["Renders", VIEWS,
    "One row per tracked component: commits, avoidable and slow renders, and what changed.",
    "Empty until a component is tracked and perf:renders is on.",
    ["deps", "highlight", "errors"]],
  errors: ["Errors", VIEWS,
    "Errors and warnings gathered by what they say, with stacks and what led to them.",
    "Its lamp turns red once the log holds one.",
    ["brief", "renders", "stream"]],
  expandAll: ["Expand all", VIEWS,
    "Opens every row of the view on screen, or closes them all.",
    "Disabled where the view has no rows. Rows a filter hides stay as they were.",
    ["stream", "renders", "errors"]],
  find: ["Find", VIEWS,
    "Filters the stream: point:, level:, tag:, kind:, -tag:, text or /pattern/. The .* key takes the whole text as a pattern.",
    "Press / to get there, and Esc to clear it. A bad pattern is left out and named in the tray.",
    ["tags", "stream", "copy"]],
  tags: ["Tags", VIEWS,
    "Narrows the stream to lines with the chosen tags: all of them (AND) or any (OR).",
    "Tags appear once a line carries one. Rst lists the tags of the log as it is now.",
    ["find", "stream"]],
  dock: ["Dock", SETTINGS,
    "Docks the panel to an edge of the window. On Right and Left the tray is a vertical rail and the log opens beside it.",
    "The choice is kept in development.",
    ["height", "theme", "moduleNav"]],
  height: ["Size", SETTINGS,
    "Sets how high the log is, or how wide on Right and Left. Drag the panel's inner edge, or focus it and use the arrow keys.",
    "Never larger than the window leaves room for.",
    ["mode", "dock"]],
  theme: ["Theme", SETTINGS,
    "Picks the panel's colours; system follows the operating system.",
    "A new theme prop from the app wins over the choice made here.",
    ["dock", "moduleNav"]],
  moduleNav: ["Module style", SETTINGS,
    "How a module's points open: Capsule in place, Popover beside the module, Strip across the panel.",
    "On Right and Left they all open as a popover beside the rail. The choice is kept in development.",
    ["modules", "dock"]],
  console: ["Console", SETTINGS,
    "Repeats the log in the browser's console.",
    "Off by default, and remembered with the points.",
    ["copy", "trace"]],
  clickOutside: ["Click outside closes", SETTINGS,
    "A press on the page closes the full panel.",
    "Only the full panel; the tray stays.",
    ["mode"]],
  agentDrawer: ["Agent details", SETTINGS,
    "Shows what a coding agent may do here, its connection, watches and pairing code.",
    "Development only. Agents see nothing unless the app calls enableAgent(). Kill locks them out of this tab.",
    ["brief", "pick"]],
  copyFormat: ["Copy as", SETTINGS,
    "ndjson copies one JSON line per event; json copies one indented array. Plugins add others.",
    "It changes only what Copy takes.",
    ["copy", "depth"]],
};

export const HELP_GROUPS: readonly (readonly [title: string, topics: readonly HelpTopicId[]])[] = [
  ["Action Rail", ["depth", "copy", "brief", "trace", "pause", "mark", "pick", "highlight", "health"]],
  ["Tray: Modules & Deps", ["modules", "deps", "clear", "mode"]],
  ["Views & Filters", ["stream", "timeline", "renders", "errors", "expandAll", "find", "tags"]],
  ["Settings & Layout", ["dock", "height", "theme", "moduleNav", "console", "clickOutside", "agentDrawer", "copyFormat"]],
];
