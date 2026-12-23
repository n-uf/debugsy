export type DebugsyTheme = "dark" | "light" | "system" | "surface" | "paper" | "contrast";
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
  readonly theme?: DebugsyTheme;
  readonly defaultVisible?: boolean;
  readonly defaultDock?: DebugsyDock;
  /** Default Alt+Shift+D */
  readonly shortcut?: ShortcutSpec | false;
  readonly cspNonce?: string;
  /** Default true */
  readonly stayInteractiveOverModals?: boolean;
  /** Default true in development */
  readonly captureReactWarnings?: boolean;
  /** Default false */
  readonly enableAgent?: boolean;
}
