/**
 * The panel's colours, once: plain hex, so a test can work out every contrast. The stylesheet makes a custom property
 * of each, and an app can set its own from outside the shadow root (`--dbg-accent: #0a6478`).
 */
import type { DebugsyTheme } from "./types";

export interface ThemeTokens {
  /** Surfaces: the chassis, the recessed log, and what's hovered, active or a badge */
  readonly bg: string;
  readonly canvas: string;
  readonly raised: string;
  /** Hairlines: no text */
  readonly line: string;
  readonly text: string;
  readonly muted: string;
  /** Also the LED of an agent that may read */
  readonly accent: string;
  readonly onAccent: string;
  readonly debug: string;
  readonly info: string;
  readonly success: string;
  /** Also the LED of an agent that may control */
  readonly warn: string;
  readonly error: string;
  readonly critical: string;
  readonly kill: string;
  readonly onKill: string;
}

export type ConcreteTheme = Exclude<DebugsyTheme, "system">;

export const THEMES: Readonly<Record<ConcreteTheme, ThemeTokens>> = {
  dark: {
    bg: "#15181d", canvas: "#0d1014", raised: "#1f242b", line: "#2c343f",
    text: "#e6e9ee", muted: "#9aa4b2", accent: "#22d3ee", onAccent: "#06222a",
    debug: "#9aa4b2", info: "#7cc4ff", success: "#5fd38d", warn: "#fbbf24", error: "#ff8a85", critical: "#ff8fb8",
    kill: "#c62a2f", onKill: "#ffffff",
  },
  light: {
    bg: "#f4f5f7", canvas: "#ffffff", raised: "#e6e9ee", line: "#cbd2db",
    text: "#16191d", muted: "#525c69", accent: "#0a6478", onAccent: "#ffffff",
    debug: "#525c69", info: "#1d56b0", success: "#136236", warn: "#7a4a00", error: "#b3201f", critical: "#9c1458",
    kill: "#b3201f", onKill: "#ffffff",
  },
  surface: {
    bg: "#d9dde3", canvas: "#eceff3", raised: "#c9cfd7", line: "#a9b2bd",
    text: "#14181d", muted: "#3f4854", accent: "#0a4c5d", onAccent: "#ffffff",
    debug: "#3f4854", info: "#17458f", success: "#0d4f2a", warn: "#5f3900", error: "#941616", critical: "#821049",
    kill: "#941616", onKill: "#ffffff",
  },
  paper: {
    bg: "#f3ecdf", canvas: "#fbf7ee", raised: "#e8dfcd", line: "#cfc3ab",
    text: "#2a2418", muted: "#5f5540", accent: "#7a3e12", onAccent: "#ffffff",
    debug: "#5f5540", info: "#25508a", success: "#2d5a25", warn: "#6b4300", error: "#9c2418", critical: "#8a1650",
    kill: "#9c2418", onKill: "#ffffff",
  },
  contrast: {
    bg: "#000000", canvas: "#000000", raised: "#1c1c1c", line: "#ffffff",
    text: "#ffffff", muted: "#d6d6d6", accent: "#ffe600", onAccent: "#000000",
    debug: "#d6d6d6", info: "#7fd4ff", success: "#6dff9c", warn: "#ffc233", error: "#ff9b94", critical: "#ffa3d1",
    kill: "#ff6a62", onKill: "#000000",
  },
};

const SURFACES = ["bg", "canvas", "raised"] as const;
const INKS = ["text", "muted", "accent", "debug", "info", "success", "warn", "error", "critical"] as const;

/** Every text colour with every surface the stylesheet puts it on */
export const CONTRAST_PAIRS: readonly (readonly [ink: keyof ThemeTokens, surface: keyof ThemeTokens])[] = [
  ...INKS.flatMap((ink) => SURFACES.map((surface) => [ink, surface] as const)),
  ["onAccent", "accent"],
  ["onKill", "kill"],
];

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const channel = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2.1 contrast of two `#rrggbb` colours, 1 to 21 */
export function contrastRatio(a: string, b: string): number {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

const kebab = (name: string): string => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

/** `--c-*` is what the stylesheet uses; `--dbg-*` is the app's to set */
export const themeCss = (): string =>
  Object.entries(THEMES)
    .map(([theme, tokens]) => {
      const lines = Object.entries(tokens as unknown as Record<string, string>).map(
        ([name, hex]) => `--c-${kebab(name)}:var(--dbg-${kebab(name)},${hex})`,
      );
      const scheme = theme === "dark" || theme === "contrast" ? "dark" : "light";
      return `.dbg-chassis[data-theme="${theme}"]{color-scheme:${scheme};${lines.join(";")}}`;
    })
    .join("\n");
