/**
 * Primitives fragment: kavun's engraved words, lamps, keycaps and fields. Controls are words, not icons; state lives in
 * `data-*` attributes, never in class names.
 *
 * LED cyan = indicator, action, progress. Caution pink = active choice, destructive, alert. Green = done. Amber
 * and red: log levels, and what holds the log still.
 *
 * A word's state never changes its size: the weight of an active word is a stroke around the letters, not a bolder
 * font, and a word that swaps its label (Pause, Resume) is as wide as the longer one.
 */
export const PRIMITIVES_CSS = `
.dbg-word{position:relative;display:inline-flex;align-items:center;gap:5px;flex:none;height:22px;margin:0;padding:0 6px;
  border:0;border-radius:var(--radius);background:transparent;cursor:pointer;white-space:nowrap;user-select:none;-webkit-user-select:none;
  font-family:var(--mono);text-transform:uppercase;letter-spacing:.06em;font-size:var(--fs-chrome);font-weight:500;
  line-height:1;color:var(--c-muted);text-shadow:var(--c-engrave);-webkit-text-stroke:0 currentColor;
  transition:color .12s,background-color .12s,box-shadow .12s,opacity .12s}
.dbg-word:hover{color:var(--c-text);background:var(--c-hover)}
.dbg-word:focus-visible{outline:2px solid var(--c-accent);outline-offset:-1px}
.dbg-word:disabled{opacity:.4;pointer-events:none}
.dbg-word[data-size="sm"]{height:18px;padding:0 4px}
.dbg-word[data-block="true"]{display:flex;width:100%}
.dbg-word[data-align="center"]{justify-content:center}
.dbg-word[data-active="true"]{color:var(--c-text);-webkit-text-stroke-width:.35px}
.dbg-word[data-tone]{-webkit-text-stroke-width:.2px}
.dbg-word[data-tone="led"]{color:var(--c-accent)}
.dbg-word[data-tone="caution"]{color:var(--c-caution)}
.dbg-word[data-tone="warn"]{color:var(--c-warn)}
.dbg-word[data-pill="true"][data-active="true"]{color:var(--c-caution);-webkit-text-stroke-width:.2px;background:transparent;
  box-shadow:inset 0 0 0 1px var(--c-caution)}
.dbg-word-label{position:relative;min-width:0;text-align:left;overflow:hidden;text-overflow:ellipsis}
.dbg-mark{position:absolute;left:50%;top:-1px;width:10px;height:3px;margin-left:-5px;border-radius:1.5px;
  background:var(--c-accent);box-shadow:0 0 5px color-mix(in srgb,var(--c-accent) 85%,transparent);animation:dbg-k-fade .14s ease-out}
.dbg-fill{position:absolute;left:0;bottom:0;height:2px;background:var(--c-accent);box-shadow:0 0 5px color-mix(in srgb,var(--c-accent) 80%,transparent);
  transition:width .3s ease;pointer-events:none}
.dbg-lamp{display:inline-block;width:7px;height:7px;border-radius:50%;flex:none;background:var(--c-led-off);
  box-shadow:var(--c-recess);transition:background-color .12s,box-shadow .12s}
.dbg-lamp[data-state="on"]{background:var(--c-accent);box-shadow:0 0 6px color-mix(in srgb,var(--c-accent) 90%,transparent)}
.dbg-lamp[data-state="partial"]{background:linear-gradient(90deg,var(--c-accent) 50%,var(--c-led-off) 50%);
  box-shadow:0 0 4px color-mix(in srgb,var(--c-accent) 55%,transparent)}
.dbg-lamp[data-state="warn"]{background:var(--c-warn);box-shadow:0 0 6px color-mix(in srgb,var(--c-warn) 80%,transparent)}
.dbg-lamp[data-state="error"]{background:var(--c-error);box-shadow:0 0 7px color-mix(in srgb,var(--c-error) 90%,transparent)}
.dbg-lamp[data-state="alert"]{background:var(--c-caution);box-shadow:0 0 7px color-mix(in srgb,var(--c-caution) 90%,transparent)}
.dbg-lamp[data-state="busy"]{background:var(--c-accent);box-shadow:0 0 6px color-mix(in srgb,var(--c-accent) 90%,transparent);animation:dbg-k-signal 1.4s ease-in-out infinite}
.dbg-segs{display:inline-flex;align-items:center;gap:2px;flex:none}
.dbg-segs>i{display:block;width:4px;height:7px;border-radius:1px;background:var(--c-led-off);box-shadow:var(--c-recess);
  transition:background-color .12s,box-shadow .12s}
.dbg-segs>i[data-on="true"]{background:var(--c-accent);box-shadow:0 0 4px color-mix(in srgb,var(--c-accent) 80%,transparent)}
.dbg-meter{position:relative;display:block;height:3px;border-radius:2px;background:var(--c-line);overflow:hidden}
.dbg-meter>i{position:absolute;inset:0 auto 0 0;border-radius:2px;background:var(--c-accent);box-shadow:0 0 5px color-mix(in srgb,var(--c-accent) 80%,transparent);
  transition:width .3s ease}
.dbg-meter[data-tone="ok"]>i{background:var(--c-success)}
.dbg-meter[data-tone="warn"]>i{background:var(--c-warn)}
.dbg-meter[data-tone="caution"]>i{background:var(--c-caution)}
.dbg-divider{display:block;width:1px;align-self:stretch;min-height:14px;margin:0 4px;flex:none;background:var(--c-line)}
.dbg-keycap{display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;border-radius:var(--radius);
  font-family:var(--mono);font-size:var(--fs-chrome);line-height:1;color:var(--c-text);white-space:nowrap;
  box-shadow:inset 0 0 0 1px var(--c-line),0 1px 0 var(--c-line)}
.dbg-field{display:block;min-width:0;height:22px;padding:3px 6px;border:0;border-radius:var(--radius);outline:none;
  font-family:var(--mono);font-size:var(--fs-chrome);line-height:1.4;letter-spacing:.02em;color:var(--c-text);
  background:var(--c-canvas);box-shadow:inset 0 0 0 1px var(--c-line);transition:box-shadow .2s,background-color .2s}
.dbg-field:focus{box-shadow:inset 0 0 0 1px var(--c-accent)}
.dbg-field[aria-invalid="true"]{box-shadow:inset 0 0 0 1px var(--c-caution)}
.dbg-scroll{overflow:auto;scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--c-muted) 35%,transparent) transparent}
.dbg-sr,.dbg-hidden{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.dbg-notice{display:flex;align-items:center;gap:8px;width:100%;min-height:28px;padding:5px 12px;text-align:left;
  font-family:var(--mono);font-size:var(--fs-small);line-height:1.4;letter-spacing:.02em;color:var(--c-text);background:var(--c-canvas);
  box-shadow:inset 3px 0 0 var(--c-muted);border-bottom:1px solid var(--c-line);animation:dbg-k-drop .18s ease-out}
.dbg-notice[data-tone="info"]{background:color-mix(in srgb,var(--c-accent) 8%,var(--c-canvas));box-shadow:inset 3px 0 0 var(--c-accent)}
.dbg-notice[data-tone="warn"]{background:color-mix(in srgb,var(--c-warn) 8%,var(--c-canvas));box-shadow:inset 3px 0 0 var(--c-warn)}
.dbg-notice[data-tone="caution"]{background:color-mix(in srgb,var(--c-caution) 8%,var(--c-canvas));box-shadow:inset 3px 0 0 var(--c-caution)}
button.dbg-notice:hover{background-image:linear-gradient(var(--c-hover),var(--c-hover))}
button.dbg-notice:focus-visible{outline:2px solid var(--c-accent);outline-offset:-2px}
.dbg-notice-body{flex:1;min-width:0;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.dbg-notice-actions{display:inline-flex;align-items:center;gap:2px;flex:none}
@keyframes dbg-k-fade{from{opacity:0}}
@keyframes dbg-k-signal{50%{opacity:.35}}
@keyframes dbg-k-drop{from{transform:translateY(-6px);opacity:0}}
`;
