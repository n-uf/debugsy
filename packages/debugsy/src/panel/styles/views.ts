/** Views fragment: the value tree, Renders, Errors, the drawer, the agent's light and the picker's outline. */
export const VIEWS_CSS = `
.dbg-key{display:inline-flex;align-items:center;justify-content:center;gap:5px;flex:none;height:18px;padding:0 6px;border-radius:var(--radius);
  font-family:var(--mono);text-transform:uppercase;letter-spacing:.06em;font-size:var(--fs-chrome);font-weight:500;line-height:1;white-space:nowrap;
  color:var(--c-accent);background:var(--c-canvas);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--c-accent) 28%,transparent);cursor:pointer;
  transition:color .12s,background-color .12s,box-shadow .12s,opacity .12s}
.dbg-key:hover:not(:disabled){background:var(--c-raised);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--c-accent) 70%,transparent)}
.dbg-key:focus-visible{outline:2px solid var(--c-accent);outline-offset:-1px}
.dbg-key:disabled{opacity:.4}
.dbg-square{width:18px;padding:0}
.dbg-kill:not(:disabled){color:var(--c-on-caution);background:var(--c-caution);box-shadow:none}
.dbg-kill:hover:not(:disabled){background:var(--c-caution);box-shadow:0 0 7px color-mix(in srgb,var(--c-caution) 70%,transparent)}
.dbg-icon{width:10px;height:10px;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round}
.dbg-label{font-family:var(--mono);text-transform:uppercase;letter-spacing:.06em;font-size:var(--fs-chrome);line-height:1.3;
  color:var(--c-muted);text-shadow:var(--c-engrave)}
.dbg-faint{color:var(--c-muted)}
.dbg-led{flex:none;width:7px;height:7px;border-radius:50%;background:var(--c-led-off);box-shadow:var(--c-recess);
  transition:background-color .12s,box-shadow .12s}
.dbg-agent{display:inline-flex;align-items:center;gap:5px;flex:none;height:18px;padding:0 4px;font-family:var(--mono);text-transform:uppercase;
  letter-spacing:.06em;font-size:var(--fs-chrome);line-height:1;color:var(--c-text);text-shadow:var(--c-engrave)}
.dbg-agent[data-agent="read"] .dbg-led{background:var(--c-accent);box-shadow:0 0 6px color-mix(in srgb,var(--c-accent) 90%,transparent)}
.dbg-agent[data-agent="control"] .dbg-led{background:var(--c-warn);box-shadow:0 0 6px color-mix(in srgb,var(--c-warn) 90%,transparent)}
.dbg-agent[data-agent="killed"]{text-decoration:line-through}

.dbg-empty{margin:auto;padding:20px;text-align:center;font-family:var(--mono);font-size:var(--fs-small);line-height:1.6;color:var(--c-muted);
  animation:dbg-k-fade .14s ease-out}
.dbg-groups{flex:1;min-height:0;overflow:auto;scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--c-muted) 35%,transparent) transparent;
  container:dbg-groups / inline-size;font-family:var(--mono);font-size:11.5px;animation:dbg-k-fade .14s ease-out}
.dbg-group{border-bottom:1px solid var(--c-line)}
.dbg-group-line{display:flex;align-items:flex-start;gap:8px;min-height:26px;padding:0 8px 0 0;transition:background-color .12s}
.dbg-group-line:hover{background:var(--c-hover)}
.dbg-group-line>.dbg-key{margin-top:4px}
.dbg-group-head{display:flex;align-items:center;gap:10px;flex:1;min-width:0;min-height:26px;padding:4px 0 4px 10px;overflow:hidden;text-align:left}
.dbg-group-head:focus-visible{outline:2px solid var(--c-accent);outline-offset:-2px}
.dbg-group-name{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
[aria-expanded="true"]>.dbg-group-name[data-short]{white-space:normal;overflow-wrap:anywhere}
.dbg-level{flex:none;width:56px;font-size:var(--fs-chrome);letter-spacing:.06em;text-transform:uppercase;color:var(--c-muted)}
.dbg-level[data-level="warn"]{color:var(--c-warn)}
.dbg-level:is([data-level="error"],[data-level="critical"]){color:var(--c-error)}
.dbg-count{flex:none;min-width:0;text-align:left;color:var(--c-muted);font-variant-numeric:tabular-nums}
.dbg-count b{font-weight:600;color:var(--c-text)}
.dbg-count[data-tone="warn"] b{color:var(--c-warn)}
.dbg-count[data-tone="error"] b{color:var(--c-error)}

.dbg-details,.dbg-drawer-body,.dbg-log-expand{display:flex;flex-direction:column;gap:8px}
.dbg-details{margin:2px 10px 8px 24px;padding:8px 10px;border-radius:var(--radius);font-size:11px;line-height:1.5;
  background:color-mix(in srgb,var(--c-raised) 60%,transparent);box-shadow:inset 0 0 0 1px var(--c-line);animation:dbg-k-fade .14s ease-out}
.dbg-full{white-space:pre-wrap;overflow-wrap:anywhere}
.dbg-block{display:flex;flex-direction:column;gap:3px;min-width:0}
.dbg-pre{max-height:220px;overflow:auto;padding:6px 8px;border-radius:var(--radius);background:var(--c-canvas);
  box-shadow:inset 0 0 0 1px var(--c-line);white-space:pre-wrap;overflow-wrap:anywhere;scrollbar-width:thin}
.dbg-caret{flex:none;align-self:center;width:0;height:0;border:4px solid transparent;border-left-color:currentColor;border-right-width:0;
  color:var(--c-muted);transition:transform .12s}
[aria-expanded="true"]>.dbg-caret{transform:rotate(90deg)}
.dbg-node{min-width:0}
.dbg-node-head{display:flex;align-items:baseline;gap:6px;max-width:100%;min-height:18px;padding:0 4px 0 14px;text-align:left}
.dbg-node-toggle{padding-left:4px;border-radius:var(--radius);transition:background-color .12s}
.dbg-node-toggle:hover{background:var(--c-hover)}
.dbg-node-toggle:focus-visible{outline:2px solid var(--c-accent);outline-offset:-1px}
.dbg-node-line{display:flex;align-items:baseline;gap:4px;max-width:100%}
.dbg-node-line>.dbg-node-head{min-width:0}
.dbg-node-copy{flex:none;height:15px;padding:0 4px;border-radius:var(--radius);font-size:10px;line-height:1;letter-spacing:.04em;text-transform:uppercase;
  color:var(--c-accent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--c-accent) 40%,transparent);opacity:0;transition:opacity .12s,background-color .12s}
.dbg-node-line:hover>.dbg-node-copy,.dbg-node-copy:focus-visible{opacity:1}
.dbg-node-copy:hover{background:var(--c-hover)}
.dbg-node-copy:focus-visible{outline:2px solid var(--c-accent);outline-offset:-1px}
@media (hover:none){.dbg-node-copy{opacity:.75}}
.dbg-children{display:flex;flex-direction:column;margin-left:8px;padding-left:8px;border-left:1px solid var(--c-line);animation:dbg-k-fade .14s ease-out}
.dbg-name{flex:none;max-width:32ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--c-json-key)}
.dbg-value{display:inline-flex;align-items:baseline;gap:5px;min-width:0;color:var(--c-muted)}
.dbg-value-text{min-width:0;overflow-wrap:anywhere}
[data-type="string"]>.dbg-value-text{color:var(--c-json-string)}
:is([data-type="number"],[data-type="bigint"])>.dbg-value-text{color:var(--c-json-number)}
:is([data-type="boolean"],[data-type="null"])>.dbg-value-text{color:var(--c-json-literal)}
[data-type="error"]>.dbg-value-text{color:var(--c-error)}
[data-type="redacted"]>.dbg-value-text{color:var(--c-warn)}
.dbg-changes{display:flex;flex-direction:column;gap:3px}
.dbg-change{display:flex;flex-direction:column;gap:3px;min-width:0}
.dbg-change-line{display:flex;flex-wrap:wrap;align-items:baseline;gap:3px 8px;max-width:100%;text-align:left}
button.dbg-change-line{border-radius:var(--radius);transition:background-color .12s}
button.dbg-change-line:hover{background:var(--c-hover)}
button.dbg-change-line:focus-visible{outline:2px solid var(--c-accent);outline-offset:-1px}
.dbg-change-line>.dbg-caret{align-self:center}
.dbg-change>.dbg-diff{margin-left:12px}
.dbg-change:is([data-verdict="equal-recreated"],[data-verdict="fn-recreated"])>.dbg-change-line>.dbg-badge{color:var(--c-warn)}

.dbg-drawer{display:flex;flex-direction:column;flex:none;width:300px;font-family:var(--mono);font-size:11px;background:var(--c-raised);
  border-left:1px solid var(--c-line);animation:dbg-k-draw .16s ease-out}
.dbg-drawer[data-leaving]{animation:dbg-k-undraw .16s ease-in forwards}
.dbg-drawer-head{display:flex;align-items:center;justify-content:space-between;flex:none;height:26px;padding:0 6px 0 10px;border-bottom:1px solid var(--c-line)}
.dbg-drawer-body{flex:1;min-height:0;overflow:auto;padding:10px;scrollbar-width:thin}
.dbg-facts{display:grid;grid-template-columns:auto minmax(0,1fr);gap:3px 12px}
.dbg-facts dt{color:var(--c-muted)}
.dbg-facts dd{overflow-wrap:anywhere}
.dbg-pairing{display:flex;align-items:center;gap:6px}
.dbg-input{flex:1;min-width:0;height:22px;padding:0 6px;border-radius:var(--radius);letter-spacing:.12em;background:var(--c-canvas);
  box-shadow:inset 0 0 0 1px var(--c-line);outline:none}
.dbg-input:focus{box-shadow:inset 0 0 0 1px var(--c-accent)}
.dbg-input:disabled{opacity:.6}
.dbg-drawer .dbg-actions{display:flex;flex-wrap:wrap;gap:6px}
@keyframes dbg-k-draw{from{margin-right:-300px}}
@keyframes dbg-k-undraw{to{margin-right:-300px}}
@container dbg-panel (width < 860px){
  .dbg-drawer{position:absolute;z-index:2;inset:0 0 0 auto;width:min(300px,100%)}
}
.dbg-drawer-settings{flex:1;min-height:0;font:400 12px/1.45 var(--sans)}

.dbg-help{display:flex;flex:1;flex-direction:column;gap:12px;min-height:0;padding:10px;animation:dbg-k-fade .14s ease-out}
.dbg-help-card{display:flex;flex:none;flex-direction:column;gap:5px;max-width:720px;padding:10px 12px 10px 14px;border-radius:var(--radius);
  background:var(--c-raised);box-shadow:inset 3px 0 0 var(--c-accent),inset 0 0 0 1px var(--c-line);animation:dbg-k-fade .14s ease-out}
.dbg-help-head{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;margin-bottom:3px}
.dbg-help-name{font-weight:600;font-size:13px}
.dbg-help-state{max-width:100%;margin-left:auto;padding:2px 8px;border-radius:9px;font-family:var(--mono);font-size:var(--fs-small);
  overflow-wrap:anywhere;color:var(--c-accent);background:var(--c-canvas);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--c-accent) 40%,transparent)}
.dbg-help-card>.dbg-label{margin-top:3px}
.dbg-help-related{display:flex;flex-wrap:wrap;align-items:center;gap:2px 4px;margin-top:5px}
.dbg-help-related>.dbg-label{margin-right:4px}
.dbg-help-topics{display:grid;flex:none;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:12px}
.dbg-help-group{display:flex;flex-direction:column;gap:4px;min-width:0}
@container dbg-panel (width < 560px){.dbg-group-head .dbg-chip{display:none}}
/* Too narrow for one line: what doesn't fit goes to the next, so that no name is squeezed out by the numbers beside it */
@container dbg-groups (width < 700px){
  .dbg-group-head{position:relative;flex-wrap:wrap;gap:2px 10px;padding-left:24px}
  .dbg-group-head>.dbg-caret{position:absolute;left:10px;top:9px}
}

.dbg-outline{position:absolute;left:0;top:0;box-sizing:border-box;border:1px solid #ffffff;outline:2px solid #0a6478;pointer-events:none}
.dbg-outline[hidden]{display:none}
.dbg-outline span{position:absolute;left:-3px;bottom:100%;margin-bottom:3px;padding:1px 6px;background:#0a6478;color:#ffffff;
  font:600 11px/16px ui-monospace,Menlo,Consolas,monospace;white-space:nowrap}
.dbg-outline-low span{bottom:auto;top:2px;left:2px}
`;
