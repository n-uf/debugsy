/**
 * Log fragment: the strip of views above the log, the log rows and the timeline.
 *
 * A closed row is exactly 24px high, hairline included: the list places its rows with that height. State lives in
 * `data-*` attributes.
 */
export const LOG_CSS = `
.dbg-views{display:flex;flex-wrap:wrap;align-items:center;gap:2px 10px;flex:none;min-height:26px;padding:2px 6px;
  background:var(--c-bg);border-bottom:1px solid var(--c-line)}
.dbg-views-start{display:flex;flex-wrap:wrap;align-items:center;gap:0 2px;min-width:0}
.dbg-views-end{display:flex;flex:1 1 300px;flex-wrap:wrap;justify-content:flex-end;align-items:center;gap:2px;min-width:0;margin-left:auto}
.dbg-views-end>.dbg-find-row{flex:1 1 130px;max-width:260px;min-width:0;margin:0 4px 0 0}
.dbg-views-end .dbg-field{width:100%}
.dbg-view-slot{display:flex;flex:none;width:calc(12ch + 38px);font-family:var(--mono);font-size:var(--fs-chrome)}
.dbg-view-modes{display:flex;align-items:center;gap:2px;animation:dbg-k-fade .14s ease-out}
.dbg-view-modes[data-leaving]{animation:dbg-k-unfade .14s ease-in forwards}
.dbg-view-all{flex:none}
.dbg-fold{display:grid;grid-template-rows:1fr;flex:none}
.dbg-fold>div{min-width:0;min-height:0}
.dbg-fold[data-entering],.dbg-fold-own{animation:dbg-k-unfold .18s ease-out}
.dbg-fold[data-entering]>div,.dbg-fold-own>div,.dbg-fold[data-leaving]>div{overflow:clip}
.dbg-fold[data-leaving]{animation:dbg-k-fold .18s ease-in forwards}
.dbg-filters{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;padding:3px 6px;background:var(--c-bg);border-bottom:1px solid var(--c-line)}
.dbg-filters>.dbg-tag-bar{margin:0}
.dbg-filters>.dbg-tags{flex:1 1 160px;min-width:0;max-height:40px}
.dbg-log{position:relative;display:flex;flex-direction:column;flex:1;min-height:0;font-family:var(--mono);
  container:dbg-logs / inline-size;animation:dbg-k-fade .14s ease-out}
.dbg-log[data-timeline="true"]{animation-name:dbg-k-swap}
.dbg-log-banners{position:sticky;top:0;z-index:2;flex:none;background:var(--c-canvas)}
.dbg-list{position:relative;flex:1;min-height:0}
.dbg-scroller{height:100%;overflow-y:auto;overflow-x:hidden;overflow-anchor:none;scrollbar-gutter:stable;scrollbar-width:thin;
  scrollbar-color:color-mix(in srgb,var(--c-muted) 35%,transparent) transparent;contain:strict}
.dbg-rows{position:relative}
.dbg-row{position:absolute;top:0;left:0;right:0;contain:layout}
.dbg-row:focus-visible{outline:2px solid var(--c-accent);outline-offset:-2px}
.dbg-latest{position:absolute;right:16px;bottom:8px;transition:opacity .12s}
.dbg-list[data-newest="first"] .dbg-latest{top:8px;bottom:auto}
.dbg-key.dbg-latest:not(.dbg-shown){opacity:0;pointer-events:none}

.dbg-log-row{position:relative;display:flex;align-items:center;gap:8px;height:24px;padding:0 10px 0 8px;overflow:hidden;
  border-bottom:1px solid var(--c-line);font-family:var(--mono);font-size:11.5px;line-height:16px;white-space:nowrap;
  color:var(--c-text);cursor:pointer;transition:background-color .12s,box-shadow .12s}
.dbg-log-row[data-alt="true"]{background-color:color-mix(in srgb,var(--c-text) 2.5%,transparent)}
.dbg-log-row[data-level="info"]{box-shadow:inset 2px 0 0 color-mix(in srgb,var(--c-muted) 45%,transparent)}
.dbg-log-row[data-level="warn"]{background-color:color-mix(in srgb,var(--c-warn) 6%,transparent);box-shadow:inset 2px 0 0 var(--c-warn)}
.dbg-log-row[data-level="error"]{background-color:color-mix(in srgb,var(--c-error) 8%,transparent);box-shadow:inset 2px 0 0 var(--c-error)}
.dbg-log-row[data-level="critical"]{background-color:color-mix(in srgb,var(--c-error) 10%,transparent);box-shadow:inset 3px 0 0 var(--c-error)}
.dbg-log-row[data-level="success"]{background-color:color-mix(in srgb,var(--c-success) 5%,transparent);box-shadow:inset 2px 0 0 var(--c-success)}
.dbg-log-row[data-kind="mark"]{background-color:color-mix(in srgb,var(--c-accent) 7%,transparent);box-shadow:inset 2px 0 0 var(--c-accent)}
.dbg-row:hover>.dbg-log-row,.dbg-log-row[data-expanded="true"]{background-image:linear-gradient(var(--c-hover),var(--c-hover))}
.dbg-log-row[data-expanded="true"]{border-bottom-color:transparent}
.dbg-log-row[data-copied="true"]{background-color:color-mix(in srgb,var(--c-success) 8%,transparent)}
.dbg-log-chev{flex:none;display:flex;align-items:center;justify-content:center;width:12px;height:16px;color:var(--c-muted)}
.dbg-log-chev svg{width:8px;height:8px;transition:transform .12s}
.dbg-log-row[data-expanded="true"] .dbg-log-chev svg{transform:rotate(90deg)}
.dbg-log-row:hover .dbg-log-chev{color:var(--c-accent)}
.dbg-log-time{flex:none;min-width:62px;font-size:var(--fs-chrome);letter-spacing:.02em;color:var(--c-muted);
  font-variant-numeric:tabular-nums}
.dbg-log-point{flex:none;min-width:112px;max-width:140px;overflow:hidden;text-overflow:ellipsis;color:var(--c-accent)}
.dbg-log-tags{flex:none;display:flex;align-items:center;gap:3px;max-width:140px;overflow:hidden}
.dbg-log-tag,.dbg-chip,.dbg-badge{flex:none;display:inline-flex;align-items:center;height:15px;padding:0 4px;border-radius:var(--radius);
  font-family:var(--mono);font-size:10px;line-height:1;letter-spacing:.02em;color:var(--c-muted);background:var(--c-canvas);
  box-shadow:inset 0 0 0 1px var(--c-line);white-space:nowrap;transition:color .12s,background-color .12s,box-shadow .12s}
.dbg-log-tag:hover{color:var(--c-accent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--c-accent) 70%,transparent)}
.dbg-log-tag:focus-visible{outline:2px solid var(--c-accent);outline-offset:-1px}
.dbg-log-tag[aria-pressed="true"]{color:var(--c-accent);background:color-mix(in srgb,var(--c-accent) 10%,var(--c-canvas));box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--c-accent) 60%,transparent)}
.dbg-log-main{flex:1;min-width:0;display:flex;align-items:center;gap:8px}
.dbg-log-msg{flex:0 1 auto;min-width:24px;overflow:hidden;text-overflow:ellipsis;color:var(--c-text)}
.dbg-log-row:is([data-level="error"],[data-level="critical"]) .dbg-log-msg{color:var(--c-error)}
.dbg-log-row[data-level="critical"] .dbg-log-msg{font-weight:700}
.dbg-log-row[data-kind="mark"] .dbg-log-msg{color:var(--c-accent)}
.dbg-log-freq{flex:none;font-size:var(--fs-chrome);font-weight:600;letter-spacing:.06em;font-variant-numeric:tabular-nums;color:var(--c-warn)}
.dbg-log-took{flex:none;font-size:var(--fs-chrome);font-variant-numeric:tabular-nums;color:var(--c-muted)}
.dbg-log-data{flex:1 1 0;min-width:0;overflow:hidden;text-overflow:ellipsis;font-size:11px;color:var(--c-muted)}
.dbg-log-copied{position:absolute;top:4px;right:8px;display:flex;align-items:center;height:16px;padding:0 6px;pointer-events:none;
  border-radius:var(--radius);font-size:var(--fs-chrome);letter-spacing:.06em;text-transform:uppercase;color:var(--c-success);background:var(--c-canvas);
  box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--c-success) 60%,transparent);animation:dbg-k-copied 1.5s ease-out both}
.dbg-log-expand{margin:2px 10px 8px 28px;padding:8px 10px;overflow-x:auto;border-radius:var(--radius);cursor:auto;
  font-family:var(--mono);font-size:11px;line-height:1.5;color:var(--c-text);background:color-mix(in srgb,var(--c-raised) 60%,transparent);
  box-shadow:inset 0 0 0 1px var(--c-line);scrollbar-width:thin;animation:dbg-k-fade .14s ease-out}
.dbg-log-empty{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:20px;text-align:center;
  font-family:var(--mono);font-size:var(--fs-small);line-height:1.6;color:var(--c-muted);pointer-events:none;
  animation:dbg-k-fade .14s ease-out}
.dbg-log-empty{flex-direction:column;gap:10px}
.dbg-log-empty>.dbg-word{pointer-events:auto}

[data-timeline="true"] .dbg-log-row,.dbg-ruler{display:grid;grid-template-columns:12px 62px 112px minmax(0,1fr) minmax(0,1.6fr);align-items:center;gap:8px;
  padding:0 10px 0 8px}
[data-timeline="true"] .dbg-log-point{min-width:0}
.dbg-ruler{flex:none;height:20px;overflow:hidden;scrollbar-gutter:stable;scrollbar-width:thin;background:var(--c-bg);
  border-bottom:1px solid var(--c-line)}
.dbg-track{grid-column:5;position:relative;height:100%}
.dbg-tick{position:absolute;top:3px;padding-left:3px;border-left:1px solid var(--c-line);font-size:10px;line-height:14px;
  color:var(--c-muted);white-space:nowrap;font-variant-numeric:tabular-nums}
.dbg-tick:last-child{padding:0 3px 0 0;border-width:0 1px 0 0;transform:translateX(-100%)}
.dbg-bar{position:absolute;top:8px;height:7px;min-width:3px;border-radius:1px;background:var(--c-accent);box-shadow:0 0 4px color-mix(in srgb,var(--c-accent) 50%,transparent)}
[data-level="debug"] .dbg-bar{background:var(--c-muted);box-shadow:none}
[data-level="success"] .dbg-bar{background:var(--c-success);box-shadow:0 0 4px color-mix(in srgb,var(--c-success) 50%,transparent)}
[data-level="warn"] .dbg-bar{background:var(--c-warn);box-shadow:0 0 4px color-mix(in srgb,var(--c-warn) 50%,transparent)}
:is([data-level="error"],[data-level="critical"]) .dbg-bar{background:var(--c-error);box-shadow:0 0 4px color-mix(in srgb,var(--c-error) 50%,transparent)}

.dbg-diff{min-width:0;padding:6px 8px;border-radius:var(--radius);background:color-mix(in srgb,var(--c-canvas) 60%,transparent);
  box-shadow:inset 0 0 0 1px var(--c-line);animation:dbg-k-fade .14s ease-out}
.dbg-diff-head{display:flex;align-items:center;gap:8px;margin-bottom:6px;padding-bottom:4px;border-bottom:1px solid var(--c-line)}
.dbg-diff-tag{font-size:var(--fs-chrome);letter-spacing:.06em;text-transform:uppercase;color:var(--c-accent)}
.dbg-diff-summary{color:var(--c-muted);font-variant-numeric:tabular-nums}
.dbg-diff-list{display:flex;flex-direction:column;gap:3px;max-height:160px;overflow-y:auto;scrollbar-width:thin}
.dbg-diff-entry{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 8px;padding:2px 6px 2px 8px;border-radius:var(--radius);
  box-shadow:inset 2px 0 0 var(--c-accent)}
.dbg-diff-entry[data-type="added"]{box-shadow:inset 2px 0 0 var(--c-success)}
.dbg-diff-entry[data-type="removed"]{box-shadow:inset 2px 0 0 var(--c-error)}
.dbg-diff-sym{flex:none;width:1ch;color:var(--c-accent)}
.dbg-diff-entry[data-type="added"] .dbg-diff-sym{color:var(--c-success)}
.dbg-diff-entry[data-type="removed"] .dbg-diff-sym{color:var(--c-error)}
.dbg-diff-key{color:var(--c-text);overflow-wrap:anywhere}
.dbg-diff-more{color:var(--c-muted)}
.dbg-diff-impact{flex:none;font-size:var(--fs-chrome);letter-spacing:.02em;color:var(--c-success);font-variant-numeric:tabular-nums}
.dbg-diff-impact[data-impact="medium"]{color:var(--c-warn)}
.dbg-diff-impact[data-impact="high"]{color:var(--c-error)}

.dbg-trunc{border-bottom:0;border-top:1px solid var(--c-line);animation-name:dbg-k-fade}
@keyframes dbg-k-swap{from{opacity:0}}
@keyframes dbg-k-unfade{to{opacity:0}}
@keyframes dbg-k-copied{0%{opacity:0}8%,85%{opacity:1}100%{opacity:0}}

@container dbg-logs (width < 440px){
  .dbg-log-tags,.dbg-log-data{display:none}
  .dbg-log-point{min-width:0;max-width:88px}
  [data-timeline="true"] .dbg-log-row,.dbg-ruler{grid-template-columns:12px 56px 0 minmax(0,1fr) minmax(0,1.4fr);gap:6px}
  [data-timeline="true"] .dbg-log-time{min-width:0;overflow:hidden}
  .dbg-tick:nth-child(even){display:none}
}
`;
