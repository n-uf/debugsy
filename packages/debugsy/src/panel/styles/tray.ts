/**
 * Tray fragment: the control tray (the strip along the panel's bottom edge), its module words and its readout.
 *
 * The readout is kavun's recessed window: canvas background, a hairline frame, monospace rows, and the action words at
 * its right end.
 *
 * The row wraps: the readout keeps at least 240px and drops to a row of its own when less is left. On a narrow panel
 * (below 720px) the module words take the first row, with a hairline under them, and wrap.
 */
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
.dbg-readout-group{display:grid;grid-template-rows:repeat(2,auto);grid-auto-flow:column;grid-auto-columns:max-content;align-content:center;justify-items:stretch;column-gap:2px;
  animation:dbg-k-tray-in .16s ease-out}
.dbg-strip{display:flex;align-items:center;gap:6px;height:30px;padding:0 8px}

.dbg-grid{display:grid;grid-auto-flow:column;grid-template-rows:repeat(2,auto);gap:1px 2px;align-items:center;
  align-content:center;justify-items:stretch}
.dbg-nav-frame{overflow:clip;overflow-clip-margin:3px;transition:width .18s ease-out}
.dbg-nav-frame>div{width:max-content;height:100%}
.dbg-nav{display:flex;align-items:stretch;height:100%;animation:dbg-k-fade .16s ease-out}
.dbg-nav>.dbg-divider{margin:2px 6px}

.dbg-advanced{display:grid;grid-template-rows:1fr;background:var(--c-bg);animation:dbg-k-unfold .18s ease-out}
.dbg-advanced[data-leaving]{animation:dbg-k-fold .18s ease-in forwards}
.dbg-advanced>div{container:dbg-adv / inline-size;min-width:0;min-height:0;max-height:40vh;overflow:hidden auto;scrollbar-width:thin}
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
@container dbg-adv (width >= 620px){.dbg-advanced-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@container dbg-adv (width >= 1180px){.dbg-advanced-grid{grid-template-columns:repeat(4,minmax(0,1fr))}}

@container dbg-panel (width < 720px){
  .dbg-tray-section:first-child{flex:1 1 100%;padding-bottom:6px;border-bottom:1px solid var(--c-line)}
  .dbg-tray-section[data-separator="true"]{padding-left:0;border-left:0}
  .dbg-nav-frame{width:100%!important}
  .dbg-nav-frame>div{width:auto}
  .dbg-nav>.dbg-grid:last-child{display:flex;flex-wrap:wrap;align-content:flex-start;gap:1px 2px;flex:1 1 0;min-width:0}
  .dbg-nav>.dbg-grid:last-child>.dbg-word{flex:1 0 auto;width:auto}
}
@container dbg-panel (width < 420px){.dbg-readout-time{display:none}}
`;
