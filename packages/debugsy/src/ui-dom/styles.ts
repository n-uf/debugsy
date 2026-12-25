/**
 * The kit's stylesheet, for a shadow root: kavun's look, hairlines and engraved words. Colours are `./themes`'.
 *
 * State lives in `data-*` attributes and never changes a control's size: an active word gets a stroke around its
 * letters, not a bolder font. `data-tone` picks a colour, `--tone`, which the word, lamp or row then uses its own way.
 *
 * The shell knows two axes, not four edges: `data-axis="y"` docks at the bottom or top and is sized by its height, `x`
 * at the right or left by its width. The edge itself only pins it and says where it slides in from (`--away`). The log
 * (`.dbg-extended`) stands beyond the tray, out of its flow, and everything slides by `translate`: opening, folding and
 * closing it move no box, so the page counts no layout shift. Each edge has a keyframe name of its own, so that a move
 * to another edge plays the slide again.
 *
 * It ships as strings, so it is written without white space: test `r19` holds all of it to 2,650 bytes gzip.
 */
import { css, THEME_CSS } from "./themes";

/**
 * The host element, in every shadow root. It is in the page's tree, where `!important` in `:host` wins over the page's
 * own `!important`. `all` leaves the writing direction out: the edges are the window's, whatever way the page reads.
 */
export const HOST_CSS: string =
  ":host{all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;direction:ltr!important;z-index:2147483000!important}" +
  "@media(prefers-reduced-motion:reduce){*,::before,::after{animation:none!important;transition:none!important}}";

/** What a shadow root has from the start, after `HOST_CSS` */
export const UI_CSS: string = /* @__PURE__ */ css(
  THEME_CSS,
  // Parts
  ".dbg-shell,.dbg-pill,[data-portal-root]{--mono:ui-monospace,Menlo,Consolas,monospace;color:var(--ui-fg);font:12px/1.45 system-ui,sans-serif}" +
  "*{box-sizing:border-box;margin:0;padding:0;border:0}" +
  "button,input{appearance:none;font:inherit;color:inherit;background:none}" +
  ":focus-visible{outline:2px solid var(--ui-accent);outline-offset:-2px}" +
  "::placeholder{color:var(--ui-dim);opacity:1}" +
  "[data-tone=led]{--tone:var(--ui-accent)}" +
  "[data-tone=ok]{--tone:var(--ui-ok)}" +
  "[data-tone=warn]{--tone:var(--ui-warn)}" +
  "[data-tone=err]{--tone:var(--ui-err)}" +
  "[data-tone=caution]{--tone:var(--ui-caution)}" +
  ".dbg-word,.dbg-group,kbd{font:500 10.5px/1 var(--mono);letter-spacing:.06em;text-transform:uppercase;white-space:nowrap;color:var(--ui-dim);text-shadow:var(--engrave,0 1px #fffa)}" +
  ".dbg-field,.dbg-readout,.dbg-row{font:11px/23px var(--mono)}" +
  ".dbg-word{position:relative;display:flex;align-items:center;gap:5px;flex:none;height:22px;padding:0 6px;border-radius:2px;cursor:pointer;transition:.12s}" +
  ".dbg-word:hover{color:var(--ui-fg);background:var(--ui-hover)}" +
  ".dbg-word:disabled{opacity:.4;pointer-events:none}" +
  ".dbg-word[data-active]{color:var(--ui-fg);-webkit-text-stroke:.35px}" +
  ".dbg-word[data-tone]{color:var(--tone)}" +
  '.dbg-word::after,.dbg-edge::after{content:"";position:absolute;margin:auto;border-radius:2px;transition:.12s}' +
  // The LED over the word that is on
  ".dbg-word::after{inset:-1px 0 auto;width:10px;height:3px;background:var(--ui-accent);box-shadow:0 0 6px var(--ui-accent);opacity:0}" +
  ".dbg-word[data-active]::after{opacity:1}" +
  ".dbg-lamp{flex:none;width:7px;height:7px;border-radius:50%;background:var(--ui-off);transition:.12s}" +
  ".dbg-lamp[data-tone]{background:var(--tone);box-shadow:0 0 6px var(--tone)}" +
  ".dbg-field{min-width:0;height:22px;padding:0 6px;border-radius:2px;background:var(--ui-canvas);box-shadow:inset 0 0 0 1px var(--ui-line);transition:.12s}" +
  ".dbg-field:focus{outline:0;box-shadow:inset 0 0 0 1px var(--ui-accent)}" +
  ".dbg-scroll{overflow:hidden auto;scrollbar-width:thin;scrollbar-color:var(--ui-off) #0000}" +
  // Shell: the panel's frame
  ".dbg-shell{position:absolute;display:flex;outline:0;pointer-events:auto;animation:var(--in) .18s}" +
  ".dbg-extended{position:absolute;display:flex;background:var(--ui-bg);box-shadow:0 0 0 1px var(--ui-line),var(--ui-shadow);animation:var(--in) .18s}" +
  "[data-leaving].dbg-shell,[data-leaving]>.dbg-extended,.dbg-extended[data-leaving]{animation:dbg-out .18s forwards}" +
  "@keyframes dbg-out{to{translate:var(--away)}}" +
  "[data-axis=y],[data-axis=y]>.dbg-extended{inset-inline:0}" +
  "[data-axis=x],[data-axis=x]>.dbg-extended{inset-block:0}" +
  "[data-axis=x]{inline-size:112px}" +
  "[data-edge=bottom]{inset-block-end:0;--in:dbg-bottom;--away:0 100%}" +
  "[data-edge=bottom]>.dbg-extended{inset-block-end:100%;flex-direction:column}" +
  "@keyframes dbg-bottom{from{translate:0 100%}}" +
  "[data-edge=top]{inset-block-start:0;--in:dbg-top;--away:0 -100%}" +
  "[data-edge=top]>.dbg-extended{inset-block-start:100%;flex-direction:column-reverse}" +
  "@keyframes dbg-top{from{translate:0 -100%}}" +
  "[data-edge=right]{inset-inline-end:0;--in:dbg-right;--away:100%}" +
  "[data-edge=right]>.dbg-extended{inset-inline-end:100%}" +
  "@keyframes dbg-right{from{translate:100%}}" +
  "[data-edge=left]{inset-inline-start:0;--in:dbg-left;--away:-100%}" +
  "[data-edge=left]>.dbg-extended{inset-inline-start:100%;flex-direction:row-reverse}" +
  "@keyframes dbg-left{from{translate:-100%}}" +
  // Over the log, which slides out from behind it
  ".dbg-control{position:relative;flex:1;min-width:0;background:var(--ui-bg);box-shadow:0 0 0 1px var(--ui-line)}" +
  ".dbg-edge{position:relative;flex:none;block-size:9px;cursor:ns-resize;touch-action:none}" +
  "[data-axis=x] .dbg-edge{block-size:auto;inline-size:9px;cursor:ew-resize}" +
  ".dbg-edge::after{inset:0;inline-size:40px;block-size:3px;background:var(--ui-off)}" +
  "[data-axis=x] .dbg-edge::after{inline-size:3px;block-size:40px}" +
  ".dbg-edge:is(:hover,:focus-visible,[data-active])::after{background:var(--ui-accent);box-shadow:0 0 6px var(--ui-accent);scale:1.6}" +
  ".dbg-body{position:relative;display:flex;flex-direction:column;block-size:var(--size);min-width:0;min-height:0;overflow:hidden;background:var(--ui-canvas);box-shadow:0 0 0 1px var(--ui-line);transition:.18s}" +
  "[data-axis=x] .dbg-body{block-size:auto;inline-size:var(--size)}" +
  "[data-resizing] .dbg-body{transition:none}" +
  ".dbg-tray{display:flex;flex-wrap:wrap;gap:6px 10px;padding:6px 10px}" +
  ".dbg-lead{display:flex;flex-wrap:wrap;align-items:center;gap:2px;min-width:0}" +
  ".dbg-readout{display:flex;flex-direction:column;justify-content:center;flex:1 240px;min-width:0;height:48px;padding:0 8px;overflow:hidden;border-radius:2px;background:var(--ui-canvas);box-shadow:inset 0 0 0 1px var(--ui-line)}" +
  ".dbg-actions{display:grid;grid:22px 22px/auto-flow;align-content:center;gap:2px}" +
  "[data-axis=x] :is(.dbg-tray,.dbg-lead,.dbg-actions){display:flex;flex-flow:column;align-items:stretch}" +
  "[data-axis=x] .dbg-tray{block-size:100%;padding:6px;overflow:hidden auto;scrollbar-width:none}" +
  "[data-axis=x] .dbg-readout{flex:1 0 96px}" +
  ".dbg-tabs{display:flex;flex:none;gap:2px;padding:2px 6px;overflow:auto hidden;scrollbar-width:none;background:var(--ui-bg);box-shadow:0 1px var(--ui-line)}" +
  // List
  ".dbg-list{position:relative;flex:1;min-height:0}" +
  ".dbg-scroller{height:100%;overflow-anchor:none;contain:strict}" +
  // `transform` places it, so it isn't among what is animated
  ".dbg-row{position:absolute;inset:0 0 auto;min-height:24px;contain:layout;border-bottom:1px solid var(--ui-line);transition:background .12s}" +
  ".dbg-row[data-tone]{background:color-mix(in srgb,var(--tone) 7%,#0000);box-shadow:inset 2px 0 var(--tone)}" +
  ".dbg-row:hover{background:var(--ui-hover)}" +
  ".dbg-latest{position:absolute;right:16px;background:var(--ui-raised);box-shadow:0 0 0 1px var(--ui-line)}" +
  ".dbg-latest:disabled{opacity:0}" +
  // What floats, in the portal root
  ".dbg-popover,.dbg-palette{display:flex;flex-direction:column;pointer-events:auto;border-radius:4px;background:var(--ui-canvas);box-shadow:0 0 0 1px var(--ui-off),var(--ui-shadow);animation:dbg-pop .18s}" +
  ".dbg-popover{position:fixed;max-width:340px;outline:0}" +
  ".dbg-popover[data-leaving],[data-leaving]>.dbg-palette{animation:dbg-pop-out .18s forwards}" +
  "@keyframes dbg-pop{from{opacity:0;translate:var(--away,0 -6px)}}" +
  "@keyframes dbg-pop-out{to{opacity:0;translate:var(--away,0 -6px)}}" +
  ".dbg-scrim{position:fixed;inset:0;padding:12vh 6px;pointer-events:auto;background:#0004;transition:.18s}" +
  // Also where it starts from: a scrim that comes on fades in
  ".dbg-scrim[data-leaving]{background:#0000}" +
  "@starting-style{.dbg-scrim{background:#0000}}" +
  ".dbg-palette{max-width:520px;max-height:60vh;margin:auto}" +
  ".dbg-palette>.dbg-field{min-height:36px}" +
  ".dbg-options{padding:4px}" +
  ".dbg-group{padding:6px}" +
  ".dbg-option{display:flex;align-items:center;justify-content:space-between;gap:6px;min-height:26px;padding:0 6px;border-radius:2px;cursor:pointer}" +
  ".dbg-option[aria-selected=true]{background:var(--ui-hover);box-shadow:inset 2px 0 var(--ui-accent)}" +
  // The headless pill, in a host that has this sheet. In one of its own it has `PILL_CSS`
  ".dbg-pill{position:fixed;inset:auto 12px 12px auto;display:flex;align-items:center;gap:2px;padding:2px 6px;pointer-events:auto;border-radius:13px;background:var(--ui-bg);box-shadow:0 0 0 1px var(--ui-off),var(--ui-shadow);animation:dbg-pop .18s}" +
  ".dbg-pill[data-leaving]{opacity:0;animation:dbg-pop-out .18s forwards}" +
  // Its status is a word and no button
  ".dbg-pill>span{cursor:default}",
);

/**
 * All that a shadow root with nothing but the pill in it needs, its host's part too: the same look, always dark. The
 * colours are `DARK`'s, written where they are used, so that it stays a fifth of the two sheets above.
 */
export const PILL_CSS: string =
  // The host takes no room: what is in it goes by the window
  ":host{all:initial!important;position:fixed!important;z-index:2147483000!important}" +
  "@media(prefers-reduced-motion:reduce){*{transition:none!important}}" +
  "[data-tone=led]{--tone:var(--dbg-accent,#28d2f5)}" +
  "[data-tone=warn]{--tone:var(--dbg-warn,#fabe46)}" +
  "[data-tone=caution]{--tone:var(--dbg-caution,#ff69be)}" +
  ".dbg-word{display:flex;align-items:center;gap:5px;height:22px;margin:0;padding:0 6px;border:0;border-radius:2px;background:none;font:500 10.5px/1 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.06em;text-transform:uppercase;color:var(--tone,var(--dbg-muted,#969daa));cursor:default}" +
  "button:hover{background:#fff1}" +
  ".dbg-lamp{width:7px;height:7px;border-radius:50%;background:var(--tone,#404347);box-shadow:0 0 6px var(--tone,#0000)}" +
  ".dbg-pill{position:fixed;right:12px;bottom:12px;display:flex;gap:2px;padding:2px 6px;border-radius:13px;background:var(--dbg-bg,#181a1e);box-shadow:0 0 0 1px #404347,0 0 28px #0007;transition:.18s}" +
  // Also where it starts from
  ".dbg-pill[data-leaving]{opacity:0;translate:0 -6px}" +
  "@starting-style{.dbg-pill{opacity:0;translate:0 -6px}}";
