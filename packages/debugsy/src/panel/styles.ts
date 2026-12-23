/**
 * The panel's stylesheet. It lives in the shadow root, so neither side's rules reach the other. The host element
 * itself is in the app's tree: `!important` in `:host` wins over the app's own `!important` there.
 */
import { themeCss } from "./themes";

export const PANEL_CSS = `
:host{all:initial !important;display:block !important;position:fixed !important;inset:0 !important;box-sizing:border-box !important;width:100% !important;height:100% !important;max-width:none !important;max-height:none !important;margin:0 !important;padding:0 !important;border:0 !important;background:none !important;overflow:hidden !important;pointer-events:none !important;z-index:2147483000 !important}
${themeCss()}
*,*::before,*::after{box-sizing:border-box}
.dbg-chassis{all:initial;--mono:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;box-sizing:border-box;position:absolute;display:flex;flex-direction:column;container:dbg / inline-size;pointer-events:auto;overflow:hidden;background:var(--c-bg);color:var(--c-text);border:1px solid var(--c-line);font:400 12px/1.45 var(--mono);text-align:left;-webkit-font-smoothing:antialiased}
.dbg-chassis:focus{outline:none}
.dbg-chassis[data-dock=bottom]{left:0;right:0;bottom:0;width:100%;height:min(340px,70%);border-width:1px 0 0;animation:dbg-up 160ms ease-out}
.dbg-chassis[data-dock=right]{top:0;right:0;bottom:0;width:min(460px,100%);border-width:0 0 0 1px;animation:dbg-left 160ms ease-out}
.dbg-chassis[data-dock=pill]{container-type:normal;right:12px;bottom:12px;flex-direction:row;align-items:center;gap:6px;padding:4px 6px;border-radius:6px;animation:dbg-up 160ms ease-out}
.dbg-chassis[data-leaving]{animation-name:dbg-down;animation-timing-function:ease-in;animation-fill-mode:forwards}
.dbg-chassis[data-dock=right][data-leaving]{animation-name:dbg-right}
@keyframes dbg-up{from{transform:translateY(calc(100% + 12px))}}
@keyframes dbg-down{to{transform:translateY(calc(100% + 12px))}}
@keyframes dbg-left{from{transform:translateX(100%)}}
@keyframes dbg-right{to{transform:translateX(100%)}}
@keyframes dbg-fade{from{opacity:0}}
@keyframes dbg-fade-out{to{opacity:0}}
@keyframes dbg-draw{from{margin-right:-300px}}
@keyframes dbg-undraw{to{margin-right:-300px}}

button,input{font:inherit;color:inherit;margin:0}
h2,h3,p,ul,ol,dl,dd,pre{margin:0;padding:0;font:inherit}
ul,ol{list-style:none}
:focus-visible{outline:2px solid var(--c-accent);outline-offset:-2px}
.dbg-hidden{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.dbg-label,.dbg-key,.dbg-agent{font-size:10px;font-weight:600;letter-spacing:.08em;text-transform:uppercase}
.dbg-label{color:var(--c-muted)}
.dbg-faint{color:var(--c-muted)}
.dbg-icon{width:12px;height:12px;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round}

.dbg-key{display:inline-flex;align-items:center;justify-content:center;gap:5px;flex:none;height:24px;padding:0 8px;border:1px solid var(--c-line);border-radius:3px;background:var(--c-bg);color:var(--c-text);line-height:1;white-space:nowrap;cursor:pointer;transition:background-color 120ms,color 120ms,border-color 120ms,opacity 120ms}
.dbg-key:hover:not(:disabled){background:var(--c-raised)}
.dbg-key[aria-pressed=true],.dbg-key[aria-expanded=true]{background:var(--c-accent);border-color:var(--c-accent);color:var(--c-on-accent)}
.dbg-key[aria-pressed=true]:hover:not(:disabled),.dbg-key[aria-expanded=true]:hover:not(:disabled){background:var(--c-accent)}
.dbg-key[aria-pressed=true]:focus-visible,.dbg-key[aria-expanded=true]:focus-visible{outline-color:var(--c-on-accent);outline-offset:-3px}
.dbg-key:disabled{cursor:default;opacity:.45}
.dbg-square{width:24px;padding:0}
.dbg-pause{min-width:62px}
.dbg-kill:not(:disabled){background:var(--c-kill);border-color:var(--c-kill);color:var(--c-on-kill)}
.dbg-kill:hover:not(:disabled){background:var(--c-kill);text-decoration:underline}
.dbg-segmented{display:inline-flex;flex:none}
.dbg-segmented .dbg-key{border-radius:0;margin-left:-1px}
.dbg-segmented .dbg-key:first-child{border-radius:3px 0 0 3px;margin-left:0}
.dbg-segmented .dbg-key:last-child{border-radius:0 3px 3px 0}

.dbg-led{flex:none;width:7px;height:7px;border-radius:50%;border:1px solid var(--c-muted);background:none;transition:background-color 120ms,border-color 120ms,box-shadow 120ms}
.dbg-led[data-state=on]{background:var(--c-accent);border-color:var(--c-accent)}
.dbg-led[data-state=part]{background:linear-gradient(90deg,var(--c-accent) 50%,transparent 50%);border-color:var(--c-accent)}
.dbg-led[data-state=error]{background:var(--c-error);border-color:var(--c-error)}
.dbg-key[aria-pressed=true] .dbg-led{border-color:currentColor}
.dbg-agent{display:inline-flex;align-items:center;gap:6px;flex:none;height:24px;padding:0 4px;color:var(--c-muted)}
.dbg-agent[data-agent=read] .dbg-led{background:var(--c-accent);border-color:var(--c-accent);box-shadow:0 0 5px var(--c-accent)}
.dbg-agent[data-agent=control] .dbg-led{background:var(--c-warn);border-color:var(--c-warn);box-shadow:0 0 5px var(--c-warn)}
.dbg-agent[data-agent=read],.dbg-agent[data-agent=control]{color:var(--c-text)}
.dbg-agent[data-agent=killed]{text-decoration:line-through}

.dbg-rail{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;flex:none;padding:6px 8px;border-bottom:1px solid var(--c-line)}
.dbg-rail .dbg-brand{color:var(--c-text);padding-right:2px}
.dbg-pill,.dbg-chassis[data-dock=pill] .dbg-brand{border-color:transparent}
.dbg-tools{display:flex;flex-wrap:wrap;align-items:center;gap:4px}
.dbg-tools-end{margin-left:auto}
.dbg-tools-end>span[data-popover]{display:inline-flex}

.dbg-body{position:relative;display:flex;flex:1;min-height:0;overflow:hidden}
.dbg-switchboard{flex:none;width:176px;overflow:auto;padding:6px 0;border-right:1px solid var(--c-line);scrollbar-width:thin}
.dbg-module{padding-bottom:6px}
.dbg-switch{display:flex;align-items:center;gap:8px;width:100%;height:22px;padding:0 10px 0 22px;border:0;background:none;color:var(--c-text);text-align:left;cursor:pointer;transition:background-color 120ms}
.dbg-switch:hover{background:var(--c-raised)}
.dbg-switch-module{padding-left:10px;font-size:10px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--c-muted)}
.dbg-switch-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dbg-main{position:relative;display:flex;flex-direction:column;flex:1;min-width:0;background:var(--c-canvas)}
.dbg-view{position:relative;display:flex;flex-direction:column;flex:1;min-height:0;animation:dbg-fade 140ms ease-out}
.dbg-filter{display:flex;align-items:center;gap:6px;flex:none;padding:6px 8px;border-bottom:1px solid var(--c-line)}
.dbg-input{flex:1;min-width:0;height:24px;padding:0 8px;border:1px solid var(--c-line);border-radius:3px;background:var(--c-canvas);color:var(--c-text)}
.dbg-input::placeholder{color:var(--c-muted);opacity:1}
.dbg-input[aria-invalid=true]{border-color:var(--c-error)}
.dbg-input:disabled{opacity:.6}

.dbg-list{position:relative;flex:1;min-height:0}
.dbg-scroller{height:100%;overflow-y:auto;overflow-x:hidden;overflow-anchor:none;scrollbar-gutter:stable;scrollbar-width:thin;contain:strict}
.dbg-rows{position:relative}
.dbg-row{position:absolute;top:0;left:0;right:0;contain:layout;border-bottom:1px solid transparent}
.dbg-row[aria-expanded=true]{background:var(--c-bg);border-bottom-color:var(--c-line)}
.dbg-row-head,.dbg-ruler{display:grid;grid-template-columns:92px 58px minmax(80px,150px) minmax(0,1fr);align-items:center;gap:8px;height:23px;padding:0 10px}
[data-timeline] .dbg-row-head,[data-timeline] .dbg-ruler{grid-template-columns:72px 58px minmax(80px,130px) minmax(0,1fr) minmax(0,1.6fr)}
.dbg-row-head{cursor:pointer;white-space:nowrap}
.dbg-row-head>span{overflow:hidden;text-overflow:ellipsis}
.dbg-row:hover{background:var(--c-raised)}
.dbg-time{color:var(--c-muted);font-variant-numeric:tabular-nums}
.dbg-level{flex:none;font-size:10px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--c-debug)}
[data-level=info] .dbg-level{color:var(--c-info)}
[data-level=success] .dbg-level{color:var(--c-success)}
[data-level=warn] .dbg-level,.dbg-level[data-level=warn]{color:var(--c-warn)}
[data-level=error] .dbg-level,.dbg-level[data-level=error]{color:var(--c-error)}
[data-level=critical] .dbg-level,.dbg-level[data-level=critical]{color:var(--c-critical)}
.dbg-point{color:var(--c-muted)}
.dbg-message{display:flex;align-items:center;gap:8px}
.dbg-message-text{flex:0 1 auto;overflow:hidden;text-overflow:ellipsis}
.dbg-preview{flex:1 1 0;overflow:hidden;text-overflow:ellipsis;color:var(--c-muted)}
.dbg-chip,.dbg-badge{flex:none;padding:0 5px;border-radius:3px;background:var(--c-raised);color:var(--c-muted);font-size:10px;line-height:15px;white-space:nowrap}
.dbg-row-head[data-kind=mark]{box-shadow:inset 0 1px 0 var(--c-accent)}
.dbg-row-head[data-kind=mark] .dbg-level,.dbg-row-head[data-kind=mark] .dbg-message{color:var(--c-accent)}
.dbg-latest{position:absolute;right:18px;bottom:10px}
.dbg-latest:not(.dbg-shown){opacity:0;pointer-events:none}
.dbg-ruler{flex:none;border-bottom:1px solid var(--c-line);overflow:hidden;scrollbar-gutter:stable;scrollbar-width:thin}
.dbg-track{position:relative;height:100%}
.dbg-tick{position:absolute;top:4px;padding-left:3px;border-left:1px solid var(--c-line);font-size:10px;color:var(--c-muted);white-space:nowrap}
.dbg-tick:last-child{padding:0 3px 0 0;border-width:0 1px 0 0;transform:translateX(-100%)}
.dbg-bar{position:absolute;top:7px;height:9px;min-width:2px;border-radius:1px;background:var(--c-info)}
[data-level=debug] .dbg-bar{background:var(--c-debug)}
[data-level=success] .dbg-bar{background:var(--c-success)}
[data-level=warn] .dbg-bar{background:var(--c-warn)}
[data-level=error] .dbg-bar{background:var(--c-error)}
[data-level=critical] .dbg-bar{background:var(--c-critical)}
[data-kind=mark] .dbg-bar{background:var(--c-accent)}
.dbg-empty{padding:24px 16px;color:var(--c-muted);text-align:center;animation:dbg-fade 140ms ease-out}
.dbg-view>.dbg-empty{position:absolute;inset:40px 0 auto;pointer-events:none}

.dbg-details{display:flex;flex-direction:column;gap:8px;padding:6px 12px 12px 24px;cursor:auto;animation:dbg-fade 140ms ease-out}
.dbg-full{white-space:pre-wrap;overflow-wrap:anywhere}
.dbg-block{display:flex;flex-direction:column;gap:3px;min-width:0}
.dbg-pre{max-height:220px;overflow:auto;padding:6px 8px;border:1px solid var(--c-line);border-radius:3px;background:var(--c-canvas);white-space:pre-wrap;overflow-wrap:anywhere;scrollbar-width:thin}
.dbg-caret{flex:none;align-self:center;width:0;height:0;border:4px solid transparent;border-left-color:currentColor;border-right-width:0;transition:transform 120ms}
[aria-expanded=true]>.dbg-caret{transform:rotate(90deg)}
.dbg-node{min-width:0}
.dbg-node-head{display:flex;align-items:baseline;gap:6px;max-width:100%;min-height:19px;padding:0 4px 0 14px;border:0;background:none;text-align:left}
.dbg-node-toggle{padding-left:4px;border-radius:3px;cursor:pointer}
.dbg-node-toggle:hover{background:var(--c-raised)}
.dbg-children{display:flex;flex-direction:column;margin-left:8px;padding-left:8px;border-left:1px solid var(--c-line)}
.dbg-name{flex:none;max-width:40%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--c-accent)}
.dbg-value{display:inline-flex;align-items:baseline;gap:5px;min-width:0}
.dbg-value-text{min-width:0;overflow-wrap:anywhere}
[data-type=string]>.dbg-value-text{color:var(--c-success)}
[data-type=number]>.dbg-value-text,[data-type=bigint]>.dbg-value-text,[data-type=boolean]>.dbg-value-text{color:var(--c-info)}
[data-type=error]>.dbg-value-text{color:var(--c-error)}
[data-type=redacted]>.dbg-value-text{color:var(--c-warn)}
[data-type=undefined]>.dbg-value-text,[data-type=null]>.dbg-value-text,[data-type=hidden]>.dbg-value-text,[data-type=cut]>.dbg-value-text,[data-type=opaque]>.dbg-value-text,[data-type=getter]>.dbg-value-text,[data-type=ref]>.dbg-value-text{color:var(--c-muted)}
.dbg-changes{display:flex;flex-direction:column;gap:3px}
.dbg-change{display:flex;flex-wrap:wrap;align-items:baseline;gap:3px 8px}
.dbg-change[data-verdict=equal-recreated]>.dbg-badge,.dbg-change[data-verdict=fn-recreated]>.dbg-badge{color:var(--c-warn)}

.dbg-groups{flex:1;min-height:0;overflow:auto;scrollbar-width:thin;animation:dbg-fade 140ms ease-out}
.dbg-group{border-bottom:1px solid var(--c-line)}
.dbg-group-line{display:flex;align-items:center;gap:8px;padding:3px 8px 3px 0}
.dbg-group-head{display:flex;align-items:center;gap:10px;flex:1;min-width:0;height:26px;padding:0 0 0 10px;border:0;background:none;text-align:left;cursor:pointer}
.dbg-group-line:hover{background:var(--c-raised)}
.dbg-group-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dbg-group-head .dbg-level{width:56px}
.dbg-count{flex:none;min-width:94px;text-align:right;color:var(--c-muted);font-variant-numeric:tabular-nums}
.dbg-count b{font-weight:600;color:var(--c-text)}
.dbg-count[data-tone=warn] b{color:var(--c-warn)}
.dbg-count[data-tone=error] b{color:var(--c-error)}
.dbg-chip+.dbg-count{min-width:44px}

.dbg-drawer{display:flex;flex-direction:column;flex:none;width:300px;border-left:1px solid var(--c-line);background:var(--c-bg);animation:dbg-draw 160ms ease-out}
.dbg-drawer[data-leaving]{animation:dbg-undraw 160ms ease-in forwards}
.dbg-drawer-head{display:flex;align-items:center;justify-content:space-between;flex:none;padding:6px 8px 6px 12px;border-bottom:1px solid var(--c-line)}
.dbg-drawer-body{display:flex;flex-direction:column;gap:12px;flex:1;min-height:0;overflow:auto;padding:10px 12px;scrollbar-width:thin}
.dbg-facts{display:grid;grid-template-columns:auto minmax(0,1fr);gap:3px 12px}
.dbg-facts dt{color:var(--c-muted)}
.dbg-facts dd{overflow-wrap:anywhere}
.dbg-pairing{display:flex;gap:6px}
.dbg-pairing .dbg-input{letter-spacing:.12em}
.dbg-actions{display:flex;flex-wrap:wrap;gap:6px}
.dbg-settings-place{position:absolute;z-index:2;top:6px;right:8px;max-width:calc(100% - 16px);max-height:calc(100% - 12px);overflow:auto;border:1px solid var(--c-line);border-radius:4px;background:var(--c-bg);animation:dbg-fade 140ms ease-out}
.dbg-settings-place[data-leaving]{animation:dbg-fade-out 140ms ease-in forwards}
.dbg-settings{display:grid;grid-template-columns:auto minmax(0,1fr);align-items:center;gap:8px 12px;padding:10px 12px}
.dbg-settings .dbg-segmented{flex-wrap:wrap}

.dbg-status{display:flex;justify-content:space-between;gap:16px;flex:none;height:22px;padding:0 10px;border-top:1px solid var(--c-line);color:var(--c-muted);font-size:11px;line-height:21px;white-space:nowrap}
.dbg-status>span{overflow:hidden;text-overflow:ellipsis}
.dbg-status>span:last-child{color:var(--c-text)}
.dbg-status>span[data-error]{color:var(--c-error)}

.dbg-outline{position:absolute;left:0;top:0;border:1px solid #ffffff;outline:2px solid #0a6478;pointer-events:none}
.dbg-outline[hidden]{display:none}
.dbg-outline span{position:absolute;left:-3px;bottom:100%;margin-bottom:3px;padding:1px 6px;background:#0a6478;color:#ffffff;font:600 11px/16px ui-monospace,Menlo,Consolas,monospace;white-space:nowrap}
.dbg-outline-low span{bottom:auto;top:2px;left:2px}

@container dbg (max-width:900px){
.dbg-switchboard{width:140px}
}
@container dbg (max-width:560px){
.dbg-body{flex-direction:column}
.dbg-switchboard{display:flex;width:auto;max-height:52px;padding:4px 6px;overflow:auto;border-right:0;border-bottom:1px solid var(--c-line)}
.dbg-module{display:flex;flex:none;padding:0 8px 0 0}
.dbg-switch,.dbg-switch-module{width:auto;padding:0 6px}
.dbg-tools-end{margin-left:0}
.dbg-drawer{position:absolute;z-index:1;inset:0 0 0 auto;width:min(300px,100%)}
.dbg-row-head{grid-template-columns:88px 56px minmax(60px,92px) minmax(0,1fr);gap:6px}
[data-timeline] .dbg-row-head,[data-timeline] .dbg-ruler{grid-template-columns:62px 56px 0 minmax(0,1fr) minmax(0,1.4fr);gap:6px}
.dbg-tick:nth-child(even){display:none}
.dbg-count{min-width:0}
}
@container dbg (max-width:440px){
.dbg-row-head .dbg-chip,.dbg-group-head .dbg-chip,.dbg-preview{display:none}
.dbg-row-head{grid-template-columns:56px minmax(56px,90px) minmax(0,1fr)}
.dbg-view:not([data-timeline]) .dbg-time{display:none}
}
@media (max-width:560px){.dbg-chassis[data-dock=bottom]{height:min(420px,70%)}}
@media (prefers-reduced-motion:reduce){*,.dbg-chassis{animation:none !important;transition:none !important}}
`;
