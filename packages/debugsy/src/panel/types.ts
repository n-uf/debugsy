export type DebugsyTheme = "dark" | "light" | "system" | "surface" | "paper" | "contrast";
/** `pill` is the panel folded to its status light */
export type DebugsyDock = "bottom" | "right" | "pill";

/** A key by its place on the keyboard (`KeyD`) and exactly these modifiers */
export interface ShortcutSpec {
  readonly code: string;
  readonly alt?: boolean;
  readonly shift?: boolean;
  readonly ctrl?: boolean;
  readonly meta?: boolean;
}

export interface DebugsyPanelProps {
  /** Default `dark` */
  readonly theme?: DebugsyTheme;
  /** Default false, or true with `defaultDock="pill"`. An agent's status light shows either way. */
  readonly defaultVisible?: boolean;
  /** Default `bottom` */
  readonly defaultDock?: DebugsyDock;
  /** Default Alt+Shift+D */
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
}
