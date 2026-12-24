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
