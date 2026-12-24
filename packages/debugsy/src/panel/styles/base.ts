/**
 * Base fragment: the host element, the sizes and the browser defaults the parts rely on. The sheet lives in the shadow
 * root, so neither side's rules reach the other. The host itself is in the app's tree: `!important` in `:host` wins
 * over the app's own `!important` there.
 */
export const BASE_CSS = `
:host{all:initial !important;display:block !important;position:fixed !important;inset:0 !important;box-sizing:border-box !important;width:100% !important;height:100% !important;max-width:none !important;max-height:none !important;margin:0 !important;padding:0 !important;border:0 !important;background:none !important;overflow:hidden !important;pointer-events:none !important;z-index:2147483000 !important}
.dbg-chassis{all:initial;--mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace;--sans:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;--radius:2px;--fs-chrome:10.5px;--fs-small:11px;--fs-body:12px;box-sizing:border-box;pointer-events:auto;color:var(--c-text);font:400 12px/1.45 var(--sans);text-align:left;-webkit-font-smoothing:antialiased}
.dbg-chassis :where(*,::before,::after){box-sizing:border-box;margin:0;padding:0;border:0 solid}
.dbg-chassis :where(button,input){-webkit-appearance:none;appearance:none;font:inherit;letter-spacing:inherit;
  text-transform:inherit;color:inherit;background:transparent;border-radius:0;box-shadow:none;outline-offset:0;
  width:auto;height:auto;min-width:0;min-height:0}
.dbg-chassis :where(button){cursor:pointer}
.dbg-chassis :where(button:disabled){cursor:default}
.dbg-chassis :where(ol,ul){list-style:none}
.dbg-chassis :where(h2,h3){font:inherit}
.dbg-chassis :where(svg){display:block}
.dbg-chassis :where(pre,kbd,code){font-family:var(--mono);font-size:1em;background:transparent}
.dbg-chassis :where(b){font-weight:bolder}
.dbg-chassis ::placeholder{color:var(--c-muted);opacity:1}
`;

/** Comes last: it takes back every animation above it */
export const STILL_CSS = `
@media (prefers-reduced-motion:reduce){.dbg-chassis,.dbg-chassis *,.dbg-chassis ::before,.dbg-chassis ::after{animation:none!important;transition:none!important}}
`;
