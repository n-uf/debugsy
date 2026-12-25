import type { FC } from "react";
import type { BudgetSpec } from "../inspect/budgets";
import type { DebugEvent, RuntimeSnapshot } from "../kernel/types";

export type DebugsyTheme = "dark" | "light" | "system" | "surface" | "paper" | "contrast";

/** `full`: the log, its action rail and the tray. `tray`: the tray alone. `none`: nothing. */
export type DebugsyPanelMode = "full" | "tray" | "none";

/** Where the panel starts, before `defaultMode`: `pill` is its tray, `bottom` and `right` are the full panel on that edge */
export type DebugsyDock = "bottom" | "right" | "pill";

/**
 * How a module's points open from the tray. `capsule`: in place, beside the other modules. `popover`: a shelf above
 * the module. `strip`: a row across the panel, above the tray.
 */
export type DebugsyModuleNavStyle = "capsule" | "popover" | "strip";

/**
 * The edge of the window the panel is docked to. On `bottom` and `top` the tray is a row along that edge and the log
 * opens above or below it. On `right` and `left` the tray is a vertical rail and the log opens beside it.
 */
export type DebugsyPanelEdge = "bottom" | "right" | "left" | "top";

/** A key by its place on the keyboard (`KeyD`) and exactly these modifiers */
export interface ShortcutSpec {
  readonly code: string;
  readonly alt?: boolean;
  readonly shift?: boolean;
  readonly ctrl?: boolean;
  readonly meta?: boolean;
}

/** A word of the app's own in the tray, such as one that opens another devtool */
export interface DebugsyExtraAction {
  /** Unique among them */
  readonly id: string;
  readonly label: string;
  /** What it does, for the tray's readout */
  readonly title?: string;
  /** Set, it is a switch, and lit when it's on */
  readonly active?: boolean;
  readonly tone?: "led" | "warn" | "caution";
  onClick(): void;
}

export interface DebugsyPanelProps {
  /** Set, it is the mode: the panel asks for another through `onModeChange` and waits for this to change */
  readonly mode?: DebugsyPanelMode;
  /** The mode it starts in, when `mode` isn't given. Default `none`. An agent's light shows either way. */
  readonly defaultMode?: DebugsyPanelMode;
  /** Called with the mode the reader asks for, by a key or a word of the panel */
  readonly onModeChange?: (mode: DebugsyPanelMode) => void;
  /** Default `dark`. The reader can choose another in the panel; a new value here wins over that. */
  readonly theme?: DebugsyTheme;
  /** Called with the theme the reader chooses in the panel */
  readonly onThemeChange?: (theme: DebugsyTheme) => void;
  /** Height of the log in px on `bottom` and `top`, without the resize edge and the tray. Default 400 */
  readonly defaultHeight?: number;
  /** Width of the log in px on `right` and `left`, without the resize edge and the tray. Default 440 */
  readonly defaultWidth?: number;
  /**
   * How a module's points open. Default `capsule`. The reader's own choice, kept in development, wins over it. On
   * `right` and `left` they always open as a popover beside the rail.
   */
  readonly defaultModuleNav?: DebugsyModuleNavStyle;
  /**
   * The edge the panel is docked to. Default `bottom`, or `right` with `defaultDock="right"`. The reader's own choice,
   * kept in development, wins over it.
   */
  readonly defaultEdge?: DebugsyPanelEdge;
  /** A press on the page closes the full panel. The reader can switch it in the panel. Default false */
  readonly closeOnClickOutside?: boolean;
  /** More words at the right end of the tray */
  readonly extraActions?: readonly DebugsyExtraAction[];
  /** Steps through the modes: none, tray, full, tray, … Default Alt+Shift+D */
  readonly shortcut?: ShortcutSpec | false;
  /**
   * More tabs, tray words, commands, row renderers and copy formats, for this panel. They are known by their `id`:
   * a list written inline in JSX loads nothing twice. `registerPanelPlugin` adds them for every panel.
   */
  readonly plugins?: readonly DebugsyPanelPlugin[];
  /**
   * Limits for the app's log, as `evaluateBudgets` of `@n-uf/debugsy/inspect` takes them. While one is broken the tray
   * says so. Checked while the page is idle, at most every 250 ms; left out, it costs nothing.
   */
  readonly budgets?: BudgetSpec;
  /** For the page's `style-src`, in a browser without constructable stylesheets */
  readonly cspNonce?: string;
  /** Default true */
  readonly stayInteractiveOverModals?: boolean;
  /** Default true. It does nothing in production. */
  readonly captureReactWarnings?: boolean;
  /**
   * Connects the agent tools as the panel mounts, where the app has loaded `@n-uf/debugsy/agent`; the panel doesn't
   * bring them. Never past a KILL. Default false
   */
  readonly enableAgent?: boolean;
  /**
   * Short for `defaultMode="full"`, or `"tray"` with `defaultDock="pill"`. Counts where neither mode prop is given.
   * Default false, and true with `defaultDock="pill"`
   */
  readonly defaultVisible?: boolean;
  /**
   * `pill` starts in the tray unless `defaultVisible` is false. The others count only with `defaultVisible`, except
   * that `right` also docks a panel opened later to that edge.
   */
  readonly defaultDock?: DebugsyDock;
}

// =============================================================================
// Plugins
// =============================================================================

/** What a plugin gets to see and do. A new object each time any of it changes. */
export interface PanelPluginContext {
  /** The log as the panel shows it: live, held still, or a trace file's */
  readonly snapshot: RuntimeSnapshot;
  readonly mode: DebugsyPanelMode;
  readonly edge: DebugsyPanelEdge;
  /** The `id` of the tab on screen. The log is `stream` */
  readonly activeTab: string;
  /** What the find field holds */
  readonly query: string;
  setTab(id: string): void;
  setQuery(q: string): void;
  setMode(mode: DebugsyPanelMode): void;
  openPalette(): void;
  /** Says it in the tray's display, and to a screen reader. Default `info` */
  announce(message: string, tone?: "info" | "warn" | "error"): void;
}

/** What ⌘K or Ctrl+K finds while the focus is in the panel */
export interface PanelCommand {
  readonly id: string;
  readonly label: string;
  /** The heading it is under */
  readonly group: string;
  /** Other words it is found by */
  readonly keywords?: readonly string[];
  /** Shown beside it. Binding it is the plugin's own affair */
  readonly shortcut?: string;
  run(ctx: PanelPluginContext): void;
}

export interface PanelTabSpec {
  /** Of a view in `LoadedPanelPlugin.views` */
  readonly id: string;
  readonly label: string;
  /** Low numbers first. Default 100; debugsy's own are below 100 */
  readonly order?: number;
  /** Called with every change of the log, so keep it cheap. Null shows none and keeps its place free */
  readonly badge?: (snapshot: RuntimeSnapshot) => string | number | null;
}

export interface PanelTrayAction {
  readonly id: string;
  readonly label: string;
  /** What it does, for the tray's display */
  readonly title?: string;
  readonly tone?: "led" | "warn" | "caution";
  /** Given, it is a switch, and lit when this says true */
  readonly active?: (ctx: PanelPluginContext) => boolean;
  onClick(ctx: PanelPluginContext): void;
}

/** One more way to copy the log, beside `ndjson` and `json` */
export interface PanelCopyFormatter {
  readonly id: string;
  readonly label: string;
  /** `events` are those to copy, oldest first, cut to the depth chosen in the panel */
  format(events: readonly DebugEvent[], snapshot: RuntimeSnapshot): string;
}

/** The part of a plugin that is fetched when it is first needed */
export interface LoadedPanelPlugin {
  /** By the `id` of the tab each is on */
  readonly views?: Readonly<Record<string, FC<{ ctx: PanelPluginContext }>>>;
  /**
   * By the event's kind (`ext:cart`) or point (`cart:total`). Closed (`expanded: false`) it stands in the row in place of
   * the message, on one line of 24px; open, it is what the row opens to.
   */
  readonly rowRenderers?: Readonly<Record<string, FC<{ event: DebugEvent; expanded: boolean }>>>;
  /** A block of its own in the settings */
  readonly SettingsSection?: FC<{ ctx: PanelPluginContext }>;
  readonly copyFormatters?: readonly PanelCopyFormatter[];
  /** For the panel's shadow root, in force before the first view shows. Colours are `--ui-*`, as in `@n-uf/debugsy/ui/dom` */
  readonly css?: string;
}

/** The part of a plugin that is there from the start: keep it small, and everything else behind `load` */
export interface DebugsyPanelPluginMeta {
  /** One for each id on a page. debugsy's own can't be replaced */
  readonly id: string;
  readonly tabs?: readonly PanelTabSpec[];
  readonly trayActions?: readonly PanelTrayAction[];
  readonly commands?: readonly PanelCommand[];
}

export interface DebugsyPanelPlugin extends DebugsyPanelPluginMeta {
  /** Called once, and again only after it has failed and the reader asks for another try */
  load(): Promise<LoadedPanelPlugin>;
}
