/**
 * Window fragment: the panel's frame. A chassis pinned to one edge of the viewport (`data-edge`), with its control tray
 * against that edge, the body (logs and the action rail) on the page's side of the tray, and a resize edge (kavun's
 * resize grip, laid flat or stood up) on the body's page side. Hairlines, not borders; the logs sit on the canvas.
 *
 * The chassis is the tray's box alone. The edge and the body (`.dbg-extended`) stand beyond it, out of its flow, and
 * slide out from behind it: opening, closing and folding them changes no box of the chassis, so the page counts no
 * layout shift. Each edge has its own animation names, so that a move to another edge plays the slide in again.
 *
 * On `bottom` and `top` the chassis is the `dbg-panel` query container; on `right` and `left` (`data-vertical`) it is
 * only as wide as the rail, so the body is the container. The narrow layout follows either one's width, not the
 * viewport's.
 *
 * At a fractional pixel ratio the page would show in a hairline where two parts meet: the log's own colour reaches 1px
 * under the tray, and the tray has one behind its strip.
 *
 * The window never grows past the viewport. The panel caps its size by the edge and the tray it measures; until it has
 * measured a tray that grew, the body gives up the difference here, so the resize edge stays on screen.
 */

/** The width of the tray stood up as a rail, which the panel takes for it until it has measured it */
export const RAIL_PX = 112;

/** An edge other than `bottom` slides in from its own side, and leaves by it */
function slide(edge: string, away: string): string {
  const chassis = `.dbg-chassis[data-edge="${edge}"]`;
  return `
${chassis}:not([data-dock="hidden"]),${chassis}>.dbg-extended{animation-name:dbg-k-in-${edge}}
${chassis}[data-leaving="true"]:not([data-dock="hidden"]),${chassis}>.dbg-extended[data-folding="true"],
${chassis}[data-leaving="true"]>.dbg-extended{animation-name:dbg-k-out-${edge}}
@keyframes dbg-k-in-${edge}{from{transform:${away}}}
@keyframes dbg-k-out-${edge}{to{transform:${away}}}`;
}

const TOP = '.dbg-chassis[data-edge="top"]:not([data-dock="hidden"])';
const VERTICAL = ".dbg-chassis[data-vertical]";
const LEFT = `${VERTICAL}[data-edge="left"]`;

const EDGES_CSS = `
${TOP}{top:0;bottom:auto}
${TOP}>.dbg-extended{top:100%;bottom:auto;flex-direction:column-reverse;
  box-shadow:0 -1px 0 var(--c-bg),0 1px 0 var(--c-line),var(--c-shadow)}
${TOP} .dbg-edge{border-bottom:0;border-top:1px solid var(--c-line)}
${TOP}>.dbg-control{display:flex;flex-direction:column-reverse;box-shadow:0 1px 0 var(--c-line),var(--c-shadow-compact)}

${VERTICAL}{container:none;top:0;bottom:0;width:var(--dbg-rail)}
${VERTICAL}[data-edge="right"]{left:auto;right:0}
${LEFT}{left:0;right:auto}
${VERTICAL}>.dbg-extended{top:0;bottom:0;left:auto;right:100%;flex-direction:row;max-height:none;
  box-shadow:1px 0 0 var(--c-bg),-1px 0 0 var(--c-line),var(--c-shadow)}
${LEFT}>.dbg-extended{left:100%;right:auto;flex-direction:row-reverse;
  box-shadow:-1px 0 0 var(--c-bg),1px 0 0 var(--c-line),var(--c-shadow)}
${VERTICAL}>.dbg-control{display:flex;flex-direction:column;flex:1;min-height:0;box-shadow:-1px 0 0 var(--c-line),var(--c-shadow-compact)}
${LEFT}>.dbg-control{box-shadow:1px 0 0 var(--c-line),var(--c-shadow-compact)}
${VERTICAL} .dbg-edge{width:9px;height:auto;cursor:ew-resize;border-bottom:0;border-right:1px solid var(--c-line)}
${LEFT} .dbg-edge{border-right:0;border-left:1px solid var(--c-line)}
${VERTICAL} .dbg-edge::after{left:3px;top:50%;width:3px;height:40px;margin:-20px 0 0;
  transition:background-color .12s,box-shadow .12s,height .12s,margin-top .12s}
${VERTICAL} .dbg-edge:is(:hover,:focus-visible,[data-active="true"])::after{height:64px;margin-top:-32px}
${VERTICAL} .dbg-body{flex:none;height:100%;min-width:0;container:dbg-panel / inline-size;transition:width .18s ease-out}
${VERTICAL}[data-resizing="true"] .dbg-body{transition:none}
.dbg-chassis[data-edge]>.dbg-extended+.dbg-control{box-shadow:none}
@media (max-width:640px){${VERTICAL}{--dbg-rail:96px}}
${slide("top", "translateY(-100%)")}${slide("right", "translateX(100%)")}${slide("left", "translateX(-100%)")}
`;

export const WINDOW_CSS = `
.dbg-chassis{--dbg-rail:${RAIL_PX}px;position:absolute;left:0;right:0;bottom:0;display:flex;flex-direction:column;align-items:stretch;
  container:dbg-panel / inline-size;max-height:100vh;max-height:100dvh;animation:dbg-k-rise .18s ease-out}
.dbg-chassis:focus{outline:none}
.dbg-chassis[data-leaving="true"]{animation:dbg-k-sink .18s ease-in forwards}
.dbg-chassis[data-dock="hidden"]{container:none;left:auto;right:12px;bottom:12px;border-radius:4px;background:var(--c-bg);
  box-shadow:0 0 0 1px var(--c-line),var(--c-shadow-compact);animation-name:dbg-k-strip-in}
.dbg-chassis[data-dock="hidden"][data-leaving="true"]{animation-name:dbg-k-strip-out}
.dbg-chassis[data-dock="hidden"]>.dbg-control{box-shadow:none}
.dbg-extended{position:absolute;left:0;right:0;bottom:100%;z-index:0;display:flex;flex-direction:column;max-height:calc(100vh - 100%);
  max-height:calc(100dvh - 100%);background:var(--c-bg);
  box-shadow:0 1px 0 var(--c-bg),0 -1px 0 var(--c-line),var(--c-shadow);animation:dbg-k-rise .18s ease-out}
.dbg-extended[data-folding="true"],.dbg-chassis[data-leaving="true"]>.dbg-extended{animation:dbg-k-sink .18s ease-in forwards}
.dbg-control{position:relative;z-index:1;flex:none;background:var(--c-bg);border-radius:inherit;box-shadow:0 -1px 0 var(--c-line),var(--c-shadow-compact)}
.dbg-extended+.dbg-control{box-shadow:none}
.dbg-edge{position:relative;display:block;width:100%;height:9px;flex:none;cursor:ns-resize;touch-action:none;outline:none;
  background:var(--c-bg);border-bottom:1px solid var(--c-line)}
.dbg-edge::after{content:"";position:absolute;left:50%;top:3px;width:40px;height:3px;margin-left:-20px;border-radius:2px;
  background:color-mix(in srgb,var(--c-muted) 35%,transparent);transition:background-color .12s,box-shadow .12s,width .12s,margin-left .12s}
.dbg-edge:focus-visible{box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--c-accent) 60%,transparent)}
.dbg-edge:hover::after,.dbg-edge:focus-visible::after,.dbg-edge[data-active="true"]::after{width:64px;margin-left:-32px;
  background:var(--c-accent);box-shadow:0 0 6px color-mix(in srgb,var(--c-accent) 70%,transparent)}
.dbg-body{position:relative;display:flex;align-items:stretch;flex:0 1 auto;min-height:0;overflow:hidden;background:var(--c-canvas);
  transition:height .18s ease-out}
.dbg-chassis[data-resizing="true"] .dbg-body{transition:none}
.dbg-content{position:relative;flex:1;min-width:0;min-height:0;display:flex;align-items:stretch;overflow:hidden}
.dbg-main{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column}
.dbg-rail{flex:none;display:flex;flex-direction:column;align-items:stretch;background:var(--c-bg);
  border-left:1px solid var(--c-line);overflow:hidden auto;scrollbar-width:none}
.dbg-rail>.dbg-actions{display:flex;flex-direction:column;align-items:stretch;gap:3px;width:84px;padding:6px 4px}
.dbg-depth{display:flex;flex-direction:column;align-items:stretch;gap:1px;margin-bottom:3px;padding-bottom:5px;border-bottom:1px solid var(--c-line)}
.dbg-depth>.dbg-label{text-align:center}
.dbg-choice{display:flex;flex-direction:column;gap:3px;margin-top:8px}
.dbg-section{flex:none;padding:8px 10px 9px;border-bottom:1px solid var(--c-line)}
.dbg-section:last-child{border-bottom:0}
.dbg-section-title{margin:0 0 7px;
  font-family:var(--mono);text-transform:uppercase;letter-spacing:.06em;font-size:var(--fs-chrome);font-weight:500;line-height:1.1;
  color:var(--c-muted);text-shadow:var(--c-engrave)}
.dbg-stats{display:grid;grid-template-columns:1fr auto;gap:3px 10px;font-family:var(--mono);font-size:var(--fs-chrome);line-height:1.3}
.dbg-stat-label{color:var(--c-muted);text-transform:uppercase;letter-spacing:.06em;text-shadow:var(--c-engrave)}
.dbg-stat-value{color:var(--c-text);font-variant-numeric:tabular-nums;text-align:right}
.dbg-stat-value[data-tone="led"]{color:var(--c-accent)}
.dbg-stat-value[data-tone="warn"]{color:var(--c-warn)}
.dbg-shortcuts{display:grid;grid-template-columns:auto 1fr;align-items:center;gap:4px 8px;font-size:var(--fs-small);
  line-height:1.2;color:var(--c-muted)}
.dbg-presets{display:flex;flex-wrap:wrap;gap:2px}
.dbg-settings{display:flex;flex-direction:column;align-items:flex-start;gap:2px}
.dbg-tag-bar{display:flex;gap:2px;margin:0 0 6px}
.dbg-tags{display:flex;flex-wrap:wrap;gap:3px;max-height:120px;overflow-y:auto;scrollbar-width:thin}
.dbg-tags>.dbg-log-tag{max-width:100%;height:18px;overflow:hidden;text-overflow:ellipsis}
.dbg-find-row{display:flex;gap:4px;margin:0 0 6px}
.dbg-find-row>.dbg-field{flex:1}
.dbg-find-row>.dbg-word{height:22px;padding:0 5px;text-transform:none}
@keyframes dbg-k-rise{from{transform:translateY(100%)}}
@keyframes dbg-k-sink{to{transform:translateY(100%)}}
@keyframes dbg-k-strip-in{from{transform:translateY(calc(100% + 12px))}}
@keyframes dbg-k-strip-out{to{transform:translateY(calc(100% + 12px))}}

@container dbg-panel (width < 560px){
  .dbg-views .dbg-word{padding:0 3px}
}
${EDGES_CSS}`;
