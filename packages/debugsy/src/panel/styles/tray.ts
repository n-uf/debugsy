/**
 * Tray fragment: the control tray (the strip along the edge the panel is docked to), its module words and its readout.
 *
 * The readout is kavun's recessed window: canvas background, a hairline frame, monospace rows, and the action words at
 * its end.
 *
 * The row wraps: the readout keeps at least 240px and drops to a row of its own when less is left. On a narrow panel
 * (below 720px) the module words take the first row, with a hairline under them, and wrap.
 *
 * An open module never makes the tray higher: as a capsule it is as high as the two rows of words, takes its width from
 * the readout and, narrow, scrolls sideways; the popover floats over the log, and only the strip adds a row. On `top`
 * the strips open under the tray and the popover below its word.
 *
 * On `right` and `left` the tray is a rail: the modules, the dependency words and the readout in one column, the panel's
 * words at its foot. A module's popover and the dependency settings open beside it, into the page.
 */

const VERTICAL = ".dbg-chassis[data-vertical]";
const LEFT = `${VERTICAL}[data-edge="left"]`;
const TOP = '.dbg-chassis[data-edge="top"]';
const RING = "color-mix(in srgb,var(--c-accent) 55%,transparent)";
const OPEN_WORD = '.dbg-nav[data-style="popover"] .dbg-word[aria-expanded="true"]';

/** A pane comes out of the tray it belongs to */
const pop = (edge: string, from: string): string => `
@keyframes dbg-k-pop-${edge}{from{opacity:0;transform:${from}}}
@keyframes dbg-k-unpop-${edge}{to{opacity:0;transform:${from}}}`;

const EDGES_CSS = `
${TOP} .dbg-tray{border-top:0;border-bottom:1px solid var(--c-line)}
${TOP} .dbg-module-strip-row{border-top:0;border-bottom:1px solid var(--c-line)}
${TOP} .dbg-advanced-grid{border-top:0;border-bottom:1px solid var(--c-line)}
${TOP} .dbg-popover{animation-name:dbg-k-pop-top}
${TOP} .dbg-popover[data-leaving]{animation-name:dbg-k-unpop-top}
${TOP} .dbg-popover-neck{top:-1px;bottom:auto}
${TOP} .dbg-nav:not([data-style="capsule"]) .dbg-word[aria-expanded="true"]::after{content:"▾"}
${TOP} ${OPEN_WORD}{border-radius:var(--radius) var(--radius) 0 0;
  box-shadow:inset 1px 0 0 ${RING},inset -1px 0 0 ${RING},inset 0 1px 0 ${RING}}

${VERTICAL} .dbg-tray{display:flex;flex-direction:column;flex:1;min-height:0;border-top:0;border-left:1px solid var(--c-line)}
${LEFT} .dbg-tray{border-left:0;border-right:1px solid var(--c-line)}
${VERTICAL} .dbg-tray-row{flex:1;flex-direction:column;flex-wrap:nowrap;gap:6px;min-height:0;padding:6px;overflow:hidden auto;scrollbar-width:none}
${VERTICAL} .dbg-tray-section{flex:none;flex-direction:column}
${VERTICAL} .dbg-tray-section[data-separator="true"]{padding:6px 0 0;border-left:0;border-top:1px solid var(--c-line)}
${VERTICAL} .dbg-tray-display{flex:1 0 auto}
${VERTICAL} .dbg-word{min-width:0}
${VERTICAL} .dbg-nav-frame{width:100%!important;overflow:visible;transition:none}
${VERTICAL} .dbg-nav-frame>div{width:auto}
${VERTICAL} .dbg-nav{flex-direction:column}
${VERTICAL} .dbg-nav>.dbg-divider{width:auto;height:1px;min-height:0;margin:4px 0}
${VERTICAL} .dbg-grid{display:flex;flex-direction:column;align-items:stretch;gap:1px;min-width:0}
${VERTICAL} .dbg-module{flex-direction:column}
${VERTICAL} .dbg-readout{flex:1 0 auto;flex-direction:column;height:auto}
${VERTICAL} .dbg-readout-screen{flex:none;height:96px;padding:0 6px}
${VERTICAL} .dbg-readout-row{flex-direction:column;align-items:stretch;justify-content:center;gap:0;max-height:none}
${VERTICAL} .dbg-readout-row .dbg-readout-msg{flex:none}
${VERTICAL} .dbg-readout-time{display:none}
${VERTICAL} .dbg-readout-point{max-width:100%}
${VERTICAL} :is(.dbg-readout-single .dbg-readout-msg,.dbg-readout-empty){display:-webkit-box;-webkit-box-orient:vertical;
  -webkit-line-clamp:6;white-space:normal;overflow-wrap:anywhere;overflow:hidden}
${VERTICAL} .dbg-readout-actions{flex:1 0 auto;flex-direction:column;justify-content:flex-end;max-width:none;padding:3px;overflow:visible;
  border-left:0;border-top:1px solid var(--c-line)}
${VERTICAL} .dbg-readout-group{grid-auto-flow:row;grid-template-rows:none;grid-template-columns:minmax(0,1fr);grid-auto-rows:18px;row-gap:1px}
${VERTICAL} .dbg-readout-unfilter{order:-1}

${VERTICAL} .dbg-nav:not([data-style="capsule"]) .dbg-word[aria-expanded="true"]::after{content:"◂"}
${LEFT} .dbg-nav:not([data-style="capsule"]) .dbg-word[aria-expanded="true"]::after{content:"▸"}
${VERTICAL} ${OPEN_WORD}{border-radius:var(--radius);box-shadow:inset 0 0 0 1px ${RING}}
${VERTICAL} .dbg-popover{right:calc(100% + 4px);max-width:min(340px,calc(var(--dbg-room) - 8px));animation-name:dbg-k-pop-right}
${VERTICAL} .dbg-popover[data-leaving]{animation-name:dbg-k-unpop-right}
${LEFT} .dbg-popover{right:auto;left:calc(100% + 4px);animation-name:dbg-k-pop-left}
${LEFT} .dbg-popover[data-leaving]{animation-name:dbg-k-unpop-left}
${VERTICAL} .dbg-popover-neck{display:none}
${VERTICAL} .dbg-advanced{position:absolute;z-index:4;top:8px;right:calc(100% + 4px);display:flex;flex-direction:column;
  width:min(340px,calc(var(--dbg-room) - 8px));max-height:calc(100% - 16px);border:1px solid var(--c-line);border-radius:4px;
  box-shadow:var(--c-shadow);animation-name:dbg-k-pop-right}
${VERTICAL} .dbg-advanced[data-leaving]{animation-name:dbg-k-unpop-right}
${LEFT} .dbg-advanced{right:auto;left:calc(100% + 4px);animation-name:dbg-k-pop-left}
${LEFT} .dbg-advanced[data-leaving]{animation-name:dbg-k-unpop-left}
${VERTICAL} .dbg-advanced>div{flex:0 1 auto;max-height:none}
${VERTICAL} .dbg-advanced-grid{border-top:0}
${pop("top", "translateY(-6px)")}${pop("right", "translateX(6px)")}${pop("left", "translateX(-6px)")}
`;

export const TRAY_CSS = `
.dbg-tray{flex:none;min-width:0;background:var(--c-bg);border-top:1px solid var(--c-line)}
.dbg-tray-row{display:flex;flex-wrap:wrap;align-items:stretch;gap:6px 10px;min-width:0;padding:6px 10px}
.dbg-tray-section{display:flex;align-items:stretch;min-width:0}
.dbg-tray-section[data-separator="true"]{padding-left:10px;border-left:1px solid var(--c-line)}
.dbg-tray-display{flex:1 1 240px;min-width:0}
.dbg-readout{display:flex;align-items:stretch;flex:1 1 0;min-width:0;height:48px;overflow:hidden;border-radius:var(--radius);
  background:var(--c-canvas);box-shadow:inset 0 0 0 1px var(--c-line),var(--c-well)}
.dbg-readout-screen{position:relative;display:flex;flex-direction:column;justify-content:center;flex:1 1 0;min-width:0;min-height:0;overflow:hidden;
  padding:0 8px;font-family:var(--mono);font-size:var(--fs-small);line-height:1.2;color:var(--c-text)}
.dbg-readout-rows{display:flex;flex-direction:column;justify-content:center;min-width:0;min-height:0;height:100%;animation:dbg-k-fade .16s ease-out}
.dbg-readout-row{display:flex;align-items:center;gap:8px;flex:1 1 0;min-width:0;min-height:0;max-height:24px;overflow:hidden;
  animation:dbg-k-tray-in .16s ease-out}
.dbg-readout-row+.dbg-readout-row{border-top:1px solid var(--c-line)}
.dbg-readout-single{display:flex;flex-direction:column;justify-content:center;gap:6px;min-width:0;animation:dbg-k-tray-in .16s ease-out}
.dbg-readout-line{display:flex;align-items:center;gap:7px;min-width:0}
.dbg-readout-time{flex:none;color:var(--c-muted);font-variant-numeric:tabular-nums;letter-spacing:.02em}
.dbg-readout-point{flex:none;max-width:40%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--c-accent)}
.dbg-readout-msg{flex:1 1 0;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--c-text)}
.dbg-readout [data-level="success"] .dbg-readout-msg{color:var(--c-success)}
.dbg-readout [data-level="warn"] .dbg-readout-msg{color:var(--c-warn)}
.dbg-readout :is([data-level="error"],[data-level="critical"]) .dbg-readout-msg{color:var(--c-error)}
.dbg-readout [data-tone="ok"] .dbg-readout-msg{color:var(--c-success)}
.dbg-readout [data-tone="warn"] .dbg-readout-msg{color:var(--c-warn)}
.dbg-readout [data-tone="caution"] .dbg-readout-msg{color:var(--c-caution)}
.dbg-readout-empty{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--c-muted)}
.dbg-readout-actions{display:flex;align-items:stretch;gap:2px;flex:none;max-width:70%;padding:0 4px;overflow-x:auto;scrollbar-width:none;border-left:1px solid var(--c-line)}
.dbg-readout-group{display:grid;grid-template-rows:repeat(2,18px);grid-auto-flow:column;grid-auto-columns:max-content;align-content:center;justify-items:stretch;column-gap:2px;
  animation:dbg-k-tray-in .16s ease-out}
.dbg-strip{display:flex;align-items:center;gap:6px;height:30px;padding:0 8px}

.dbg-grid{display:grid;grid-auto-flow:column;grid-template-rows:repeat(2,auto);gap:1px 2px;align-items:center;
  align-content:center;justify-items:stretch}
.dbg-nav-frame{overflow:clip;overflow-clip-margin:3px;transition:width .18s ease-out}
.dbg-nav-frame>div{width:max-content;height:100%}
.dbg-nav{display:flex;align-items:stretch;height:100%;animation:dbg-k-fade .16s ease-out}
.dbg-nav>.dbg-divider{margin:2px 6px}
.dbg-nav .dbg-word{-webkit-touch-callout:none}
.dbg-charge{position:absolute;left:0;bottom:0;width:0;height:2px;background:var(--c-accent);pointer-events:none;
  box-shadow:0 0 5px color-mix(in srgb,var(--c-accent) 80%,transparent)}
.dbg-charge[data-on]{width:100%;transition:width .35s linear}
.dbg-module{display:flex;min-width:0}
.dbg-module[data-open]{display:grid;grid-row:span 2;grid-template-columns:auto auto auto;grid-template-rows:repeat(2,21px);row-gap:1px;
  align-items:center;padding:0 2px;border:1px solid color-mix(in srgb,var(--c-accent) 45%,transparent);border-radius:var(--radius);
  background:var(--c-canvas)}
.dbg-module[data-open]>.dbg-word{grid-column:1;grid-row:1;height:21px}
.dbg-module-side{display:flex;grid-column:1;grid-row:2;align-items:center;justify-content:space-between;gap:6px;padding-left:6px;
  animation:dbg-k-fade .14s ease-out}
.dbg-module[data-open]>.dbg-divider{grid-column:2;grid-row:1 / -1;min-height:0;margin:3px 5px;animation:dbg-k-fade .14s ease-out}
.dbg-module-points{display:grid;grid-column:3;grid-row:1 / -1;grid-auto-flow:column;grid-template-rows:repeat(2,21px);gap:1px 2px;
  max-width:min(30cqw,480px);overflow-x:auto;scrollbar-width:none;animation:dbg-k-fade .14s ease-out}
.dbg-module-points>.dbg-word{height:21px}
.dbg-module[data-leaving]>:not(.dbg-word){animation:dbg-k-unfade .14s ease-in forwards}
.dbg-module-count{flex:none;font-family:var(--mono);font-size:var(--fs-chrome);line-height:1;font-variant-numeric:tabular-nums;white-space:nowrap;
  color:var(--c-muted)}
.dbg-nav:not([data-style="capsule"]) .dbg-word[aria-expanded="true"]{color:var(--c-accent);background:var(--c-canvas);
  box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--c-accent) 55%,transparent),0 0 8px color-mix(in srgb,var(--c-accent) 35%,transparent)}
.dbg-nav:not([data-style="capsule"]) .dbg-word[aria-expanded="true"]::after{content:"▴";position:absolute;right:0;top:50%;translate:0 -50%;
  font-size:8px;line-height:1;color:var(--c-accent)}
.dbg-nav[data-style="popover"] .dbg-word[aria-expanded="true"]{border-radius:0 0 var(--radius) var(--radius);
  box-shadow:inset 1px 0 0 color-mix(in srgb,var(--c-accent) 55%,transparent),inset -1px 0 0 color-mix(in srgb,var(--c-accent) 55%,transparent),
  inset 0 -1px 0 color-mix(in srgb,var(--c-accent) 55%,transparent)}

.dbg-popover{position:absolute;z-index:3;display:flex;flex-direction:column;width:max-content;min-width:200px;max-width:min(340px,calc(100% - 16px));
  background:var(--c-canvas);border:1px solid color-mix(in srgb,var(--c-accent) 55%,transparent);border-radius:4px;box-shadow:var(--c-shadow);
  animation:dbg-k-pop .18s ease-out}
.dbg-popover[data-leaving]{animation:dbg-k-unpop .18s ease-in forwards}
.dbg-popover-head{display:flex;flex:none;align-items:center;gap:8px;padding:4px 4px 4px 10px;border-bottom:1px solid var(--c-line)}
.dbg-popover-head>.dbg-pane-close{margin-left:auto}
.dbg-popover-rows{display:flex;flex-direction:column;gap:1px;min-height:0;overflow:auto;padding:4px;scrollbar-width:thin}
.dbg-popover-rows>.dbg-word{height:auto;min-height:22px;padding:4px 6px;white-space:normal;text-align:left}
.dbg-popover-rows .dbg-word-label{display:flex;flex-direction:column;gap:2px}
.dbg-module-desc{font-family:var(--sans);font-size:var(--fs-small);line-height:1.3;letter-spacing:0;text-transform:none;color:var(--c-muted);
  -webkit-text-stroke:0}
.dbg-popover-neck{position:absolute;bottom:-1px;height:1px;background:var(--c-canvas);
  border-left:1px solid color-mix(in srgb,var(--c-accent) 55%,transparent);border-right:1px solid color-mix(in srgb,var(--c-accent) 55%,transparent)}

.dbg-advanced,.dbg-module-strip{display:grid;grid-template-rows:1fr;background:var(--c-bg);animation:dbg-k-unfold .18s ease-out}
.dbg-advanced[data-leaving],.dbg-module-strip[data-leaving]{animation:dbg-k-fold .18s ease-in forwards}
.dbg-advanced>div,.dbg-module-strip>div{min-width:0;min-height:0;max-height:40vh;overflow:hidden auto;scrollbar-width:thin}
.dbg-advanced>div{container:dbg-adv / inline-size}
.dbg-module-strip-row{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;padding:4px 10px;border-top:1px solid var(--c-line)}
.dbg-module-strip-row>.dbg-divider{height:16px;min-height:0;margin:0;align-self:center}
.dbg-module-strip-points{display:flex;flex:1 1 200px;flex-wrap:wrap;gap:1px 2px;min-width:0}

.dbg-agent-slot{position:relative;display:inline-flex}
.dbg-agent-open{position:absolute;inset:0;border-radius:var(--radius);cursor:pointer}
.dbg-agent-open:hover{background:var(--c-hover)}
.dbg-agent-open:focus-visible{outline:2px solid var(--c-accent);outline-offset:-1px}
.dbg-advanced-grid{display:grid;grid-template-columns:minmax(0,1fr);gap:1px;border-top:1px solid var(--c-line);background:var(--c-line)}
.dbg-advanced-group{display:grid;grid-template-columns:64px minmax(0,1fr);gap:3px 8px;align-content:start;align-items:center;min-width:0;
  padding:7px 10px 8px;background:var(--c-bg)}
.dbg-advanced-group>*{grid-column:2;min-width:0}
.dbg-advanced-group>.dbg-label{grid-column:1;align-self:start;line-height:18px}
.dbg-advanced-words{display:flex;flex-wrap:wrap;gap:1px 2px}
.dbg-advanced-hint{font-size:var(--fs-small);line-height:1.35;color:var(--c-muted)}
.dbg-advanced-value{font-family:var(--mono);font-size:var(--fs-small);line-height:18px;font-variant-numeric:tabular-nums}
.dbg-advanced-value>span{white-space:nowrap}
.dbg-advanced-value>span+span{color:var(--c-muted)}
.dbg-advanced-code{justify-self:start;max-width:100%;padding:0 4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border-radius:var(--radius);
  font-family:var(--mono);font-size:var(--fs-small);line-height:18px;text-align:left;transition:background-color .12s,color .12s}
.dbg-advanced-code:hover{color:var(--c-accent);background:var(--c-hover)}
.dbg-advanced-code:focus-visible{outline:2px solid var(--c-accent);outline-offset:-1px}
@keyframes dbg-k-tray-in{from{opacity:0}}
@keyframes dbg-k-unfold{from{grid-template-rows:0fr}}
@keyframes dbg-k-fold{to{grid-template-rows:0fr}}
@keyframes dbg-k-pop{from{opacity:0;transform:translateY(6px)}}
@keyframes dbg-k-unpop{to{opacity:0;transform:translateY(6px)}}
@container dbg-adv (width >= 620px){.dbg-advanced-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@container dbg-adv (width >= 1180px){.dbg-advanced-grid{grid-template-columns:repeat(4,minmax(0,1fr))}}
@container dbg-panel (width >= 720px){.dbg-tray-row[data-capsule]{flex-wrap:nowrap}}

@container dbg-panel (width < 720px){
  .dbg-tray-section:first-child{flex:1 1 100%;padding-bottom:6px;border-bottom:1px solid var(--c-line)}
  .dbg-tray-section[data-separator="true"]{padding-left:0;border-left:0}
  .dbg-nav-frame{width:100%!important}
  .dbg-nav-frame>div{width:auto}
  .dbg-nav>.dbg-grid:last-child{display:flex;flex-wrap:wrap;align-content:flex-start;gap:1px 2px;flex:1 1 0;min-width:0}
  .dbg-nav>.dbg-grid:last-child>.dbg-module{flex:1 0 auto}
  .dbg-nav[data-capsule]{overflow-x:auto;scrollbar-width:none}
  .dbg-nav[data-capsule]>.dbg-grid:last-child{display:grid;flex:none}
  .dbg-module-points{max-width:none;overflow:visible}
}
@container dbg-panel (width < 420px){.dbg-readout-time{display:none}}
${EDGES_CSS}`;
