/** The panel's stylesheet: kavun's fragments, for a shadow root. `--c-*` colours are the theme's (`../themes`). */
import { themeCss } from "../themes";
import { BASE_CSS, STILL_CSS } from "./base";
import { LOG_CSS } from "./log";
import { PRIMITIVES_CSS } from "./primitives";
import { TRAY_CSS } from "./tray";
import { VIEWS_CSS } from "./views";
import { WINDOW_CSS } from "./window";

export const PANEL_CSS = `${BASE_CSS}${themeCss()}${PRIMITIVES_CSS}${WINDOW_CSS}${TRAY_CSS}${LOG_CSS}${VIEWS_CSS}${STILL_CSS}`;
