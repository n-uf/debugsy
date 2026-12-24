/**
 * The panel's colours: kavun's dossier themes. `dark` is its panel at night, `light` its "Panel"; `surface`, `paper`
 * and `contrast` keep their names. The stylesheet makes a custom property of each, and an app can set its own from
 * outside the shadow root (`--dbg-accent: #0a6478`).
 *
 * Text colours and the surfaces are plain hex, so a test can work out every contrast. Kavun's accents were tuned for
 * lamps, and the panel also reads them as small text, so the light themes darken them: 4.5:1 on every surface, and on
 * a row tinted by its level with the pointer over it.
 */
import type { DebugsyTheme } from "./types";

export interface ThemeTokens {
  /** Chrome: the tray, the rail, the window's edge */
  readonly bg: string;
  /** Recessed: the log, the readout, fields */
  readonly canvas: string;
  /** The sidebar and the drawer */
  readonly raised: string;
  /** Hairlines: no text */
  readonly line: string;
  /** The wash under the pointer */
  readonly hover: string;
  readonly text: string;
  /** Engraved words */
  readonly muted: string;
  /** LED cyan: indicators, actions, progress. Also the light of an agent that may read */
  readonly accent: string;
  /** Caution pink: the active choice, what destroys, an alert */
  readonly caution: string;
  /** Text on a solid caution fill */
  readonly onCaution: string;
  readonly success: string;
  /** Also the light of an agent that may control */
  readonly warn: string;
  readonly error: string;
  readonly jsonKey: string;
  readonly jsonNumber: string;
  readonly jsonString: string;
  readonly jsonLiteral: string;
  /** An unlit lamp */
  readonly ledOff: string;
  /** Whole shadows. `shadow`, `shadowCompact` and `well` join a list, so they can't be `none` */
  readonly engrave: string;
  readonly shadow: string;
  readonly shadowCompact: string;
  readonly recess: string;
  readonly well: string;
}

export type ConcreteTheme = Exclude<DebugsyTheme, "system">;

const LIGHT_SHADE = {
  shadow: "0 -10px 28px rgb(0 0 0 / .12)",
  shadowCompact: "0 -3px 10px rgb(0 0 0 / .08)",
  recess: "inset 0 1px 1px rgb(0 0 0 / .22)",
  well: "inset 0 1px 2px rgb(0 0 0 / .1)",
} as const;

export const THEMES: Readonly<Record<ConcreteTheme, ThemeTokens>> = {
  dark: {
    bg: "#181a1e", canvas: "#0e1013", raised: "#202329", line: "rgb(255 255 255 / .09)", hover: "rgb(255 255 255 / .06)",
    text: "#e2e6ec", muted: "#969daa", accent: "#28d2f5", caution: "#ff69be", onCaution: "#0a0c10",
    success: "#4ade80", warn: "#fabe46", error: "#ff6868",
    jsonKey: "#e2e6ec", jsonNumber: "#28d2f5", jsonString: "#4ade80", jsonLiteral: "#ff69be",
    ledOff: "#3c414a", engrave: "0 -1px 0 rgb(0 0 0 / .7)",
    shadow: "0 -14px 36px rgb(0 0 0 / .45)", shadowCompact: "0 -4px 14px rgb(0 0 0 / .22)",
    recess: "inset 0 1px 1px rgb(0 0 0 / .35)", well: "inset 0 1px 3px rgb(0 0 0 / .45)",
  },
  light: {
    bg: "#eceef1", canvas: "#dee2e8", raised: "#f4f5f7", line: "rgb(0 0 0 / .1)", hover: "rgb(0 0 0 / .055)",
    text: "#242a34", muted: "#4a505c", accent: "#005677", caution: "#a10f61", onCaution: "#ffffff",
    success: "#06622b", warn: "#794300", error: "#a0121c",
    jsonKey: "#242a34", jsonNumber: "#006289", jsonString: "#0b6a2f", jsonLiteral: "#ad136a",
    ledOff: "#bec3cc", engrave: "0 1px 0 rgb(255 255 255 / .65)", ...LIGHT_SHADE,
  },
  surface: {
    bg: "#f3f4f6", canvas: "#e8eaee", raised: "#f8f9fa", line: "rgb(0 0 0 / .09)", hover: "rgb(0 0 0 / .05)",
    text: "#282e38", muted: "#505662", accent: "#005d7e", caution: "#aa1267", onCaution: "#ffffff",
    success: "#09682f", warn: "#7f4900", error: "#a8141e",
    jsonKey: "#282e38", jsonNumber: "#006890", jsonString: "#0e7032", jsonLiteral: "#b61670",
    ledOff: "#c4c8d0", engrave: "0 1px 0 rgb(255 255 255 / .7)", ...LIGHT_SHADE,
  },
  paper: {
    bg: "#f4eee0", canvas: "#e8e0ce", raised: "#faf6ec", line: "rgb(60 40 20 / .12)", hover: "rgb(60 40 20 / .06)",
    text: "#34281c", muted: "#5e4e3c", accent: "#005872", caution: "#a21658", onCaution: "#ffffff",
    success: "#156129", warn: "#7b4400", error: "#a01a16",
    jsonKey: "#34281c", jsonNumber: "#00627e", jsonString: "#1c6a2e", jsonLiteral: "#aa1a5e",
    ledOff: "#cdc4b2", engrave: "0 1px 0 rgb(255 252 244 / .7)",
    shadow: "0 -10px 28px rgb(60 40 20 / .14)", shadowCompact: "0 -3px 10px rgb(60 40 20 / .1)",
    recess: "inset 0 1px 1px rgb(60 40 20 / .24)", well: "inset 0 1px 2px rgb(60 40 20 / .12)",
  },
  // Kavun's contrast reads its pages on white. Here the pages are the logs: the canvas is white, the chrome light grey
  contrast: {
    bg: "#e8eaee", canvas: "#ffffff", raised: "#ffffff", line: "rgb(0 0 0 / .4)", hover: "rgb(0 0 0 / .08)",
    text: "#000000", muted: "#2d2d32", accent: "#005f82", caution: "#b3005e", onCaution: "#ffffff",
    success: "#006928", warn: "#875000", error: "#a00000",
    jsonKey: "#000000", jsonNumber: "#005578", jsonString: "#005f23", jsonLiteral: "#aa005a",
    ledOff: "#aaaaaf", engrave: "none",
    shadow: "0 -2px 0 rgb(0 0 0)", shadowCompact: "0 -2px 0 rgb(0 0 0)",
    recess: "inset 0 0 0 1px rgb(0 0 0 / .55)", well: "inset 0 0 0 1px rgb(0 0 0 / .6)",
  },
};

const SURFACES = ["bg", "canvas", "raised"] as const;
const INKS = [
  "text", "muted", "accent", "caution", "success", "warn", "error", "jsonKey", "jsonNumber", "jsonString", "jsonLiteral",
] as const;

/** Every text colour with every surface the stylesheet puts it on */
export const CONTRAST_PAIRS: readonly (readonly [ink: keyof ThemeTokens, surface: keyof ThemeTokens])[] = [
  ...INKS.flatMap((ink) => SURFACES.map((surface) => [ink, surface] as const)),
  ["onCaution", "caution"],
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
        ([name, value]) => `--c-${kebab(name)}:var(--dbg-${kebab(name)},${value})`,
      );
      return `.dbg-chassis[data-theme="${theme}"]{color-scheme:${theme === "dark" ? "dark" : "light"};${lines.join(";")}}`;
    })
    .join("\n");
