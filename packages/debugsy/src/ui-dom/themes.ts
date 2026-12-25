/**
 * The six themes. Each gives eight seeds, kavun's colours for a panel of dense small text; the surfaces and washes
 * around them are mixed from those, once, on the host. Only where a mix can't say it does a theme set one outright.
 *
 * `--ui-*` is what the stylesheets use. `--dbg-*` is the page's to set, from outside the shadow root
 * (`--dbg-accent: #0a6478`), and wins over the theme. Its names are v2's, so `--ui-fg` is `--dbg-text` there.
 *
 * - bg: chrome (the tray, the tabs, the window's edge). canvas: recessed (the log, fields). raised: above the chrome
 * - fg: text. dim: engraved words. line: hairlines, no text
 * - accent: LED cyan, for indicators, actions and progress. caution: pink, for what destroys and for alerts
 * - ok, warn, err: levels
 *
 * All text is at least 4.5:1 on all three surfaces, also under a level's tint or the pointer's wash.
 */

export const THEME_NAMES = ["dark", "light", "system", "surface", "paper", "contrast"] as const;
/** `system` is `dark` or `light`, as the reader's system is, and changes with it */
export type UiTheme = (typeof THEME_NAMES)[number];

/** Joins rules. A call marked pure is what a bundler can drop where nobody uses the sheet; a `+` of names isn't. */
export const css = (...rules: readonly string[]): string => rules.join("");

const DARK =
  "color-scheme:dark;--ui-bg:var(--dbg-bg,#181a1e);--ui-fg:var(--dbg-text,#e2e6ec);--ui-dim:var(--dbg-muted,#969daa);--ui-accent:var(--dbg-accent,#28d2f5);--ui-ok:var(--dbg-success,#4ade80);--ui-warn:var(--dbg-warn,#fabe46);--ui-err:var(--dbg-error,#ff6868);--ui-line:var(--dbg-line,#ffffff17);" +
  // A dark room: deeper wells, less lift, and a pink that mixing its red can't reach
  "--ui-caution:var(--dbg-caution,#ff69be);--sink:42%;--lift:4%;--shade:#0007;--engrave:0 -1px #000a}";

export const THEME_CSS: string = /* @__PURE__ */ css(
  ":host{color-scheme:light;--ui-bg:var(--dbg-bg,#eceef1);--ui-fg:var(--dbg-text,#242a34);--ui-dim:var(--dbg-muted,#4a505c);--ui-accent:var(--dbg-accent,#005677);--ui-ok:var(--dbg-success,#06622b);--ui-warn:var(--dbg-warn,#794300);--ui-err:var(--dbg-error,#a0121c);--ui-line:var(--dbg-line,#0000001a);" +
  // The mixes. A theme below changes what goes in, or sets the outcome
  "--ui-caution:var(--dbg-caution,color-mix(in srgb,#a0f 30%,var(--ui-err)));--ui-canvas:var(--dbg-canvas,color-mix(in srgb,#000 var(--sink,6%),var(--ui-bg)));--ui-raised:var(--dbg-raised,color-mix(in srgb,#fff var(--lift,50%),var(--ui-bg)));--ui-hover:var(--dbg-hover,color-mix(in srgb,var(--ui-fg) 6%,#0000));--ui-off:var(--dbg-led-off,color-mix(in srgb,var(--ui-fg) 20%,var(--ui-bg)));--ui-shadow:var(--dbg-shadow,0 0 28px var(--shade,#0002))}" +
  "@media(prefers-color-scheme:dark){:host([data-theme=system]){",
  DARK,
  "}:host([data-theme=dark]){",
  DARK,
  ":host([data-theme=surface]){--ui-bg:var(--dbg-bg,#f3f4f6);--ui-fg:var(--dbg-text,#282e38);--ui-dim:var(--dbg-muted,#505662);--ui-accent:var(--dbg-accent,#005d7e);--ui-ok:var(--dbg-success,#09682f);--ui-warn:var(--dbg-warn,#7f4900);--ui-err:var(--dbg-error,#a8141e);--ui-line:var(--dbg-line,#0000001a)}" +
  ":host([data-theme=paper]){--ui-bg:var(--dbg-bg,#f4eee0);--ui-fg:var(--dbg-text,#34281c);--ui-dim:var(--dbg-muted,#5e4e3c);--ui-accent:var(--dbg-accent,#005872);--ui-ok:var(--dbg-success,#156129);--ui-warn:var(--dbg-warn,#7b4400);--ui-err:var(--dbg-error,#a01a16);--ui-line:var(--dbg-line,#3c28141f)}" +
  // Its pages are the logs: they are white, the chrome is grey, and lines take the place of shadows
  ":host([data-theme=contrast]){--ui-bg:var(--dbg-bg,#e8eaee);--ui-fg:var(--dbg-text,#000);--ui-dim:var(--dbg-muted,#2d2d32);--ui-accent:var(--dbg-accent,#005f82);--ui-ok:var(--dbg-success,#006928);--ui-warn:var(--dbg-warn,#875000);--ui-err:var(--dbg-error,#a00000);--ui-line:var(--dbg-line,#0006);--ui-canvas:var(--dbg-canvas,#fff);--lift:100%;--engrave:none;--ui-shadow:var(--dbg-shadow,0 0 0 2px #000)}",
);
