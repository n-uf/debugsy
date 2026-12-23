/** `AGENT · KILL`: the least a page shows while an agent may look and no panel is there to say so. */

/** The panel's own element */
const PANEL = "debugsy-host";
const BADGE = "data-debugsy-agent-badge";

const HOST = "all:initial;position:fixed;right:12px;bottom:12px;z-index:2147483646";
const BUTTON =
  "all:unset;box-sizing:border-box;display:flex;align-items:center;gap:6px;height:26px;padding:0 10px;cursor:pointer;" +
  "font:600 11px/1 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.04em;white-space:nowrap;" +
  "color:#f4f4f5;background:#18181b;border:1px solid #52525b;border-radius:13px;box-shadow:0 1px 4px rgb(0 0 0/.3)";
const LAMP = "width:6px;height:6px;border-radius:3px;background:";
const LIT = { read: "#22d3ee", control: "#fbbf24" };
const FOCUS = "2px solid #22d3ee";
const FADE_MS = 140;

/** Fades unless the reader asked for less motion. `then` runs at once where nothing is animated. */
function fade(element: Element, to: 0 | 1, then?: () => void): void {
  const still = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (still || document.hidden || typeof element.animate !== "function") return then?.();
  const animation = element.animate([{ opacity: 1 - to }, { opacity: to }], { duration: FADE_MS, easing: "ease-out", fill: "forwards" });
  if (then) animation.onfinish = then;
}

function makeBadge(permission: "read" | "control", kill: () => void): HTMLElement {
  const host = document.createElement("div");
  host.setAttribute(BADGE, "");
  host.style.cssText = HOST;
  const button = document.createElement("button");
  button.type = "button";
  button.style.cssText = BUTTON;
  button.title = `A coding agent may ${permission === "read" ? "read" : "read and steer"} this page's debug log. Click to cut it off in this tab.`;
  const lamp = document.createElement("span");
  lamp.style.cssText = LAMP + LIT[permission];
  button.append(lamp, "AGENT · KILL");
  button.addEventListener("click", kill);
  // `all: unset` took the focus ring, and inline styles have no :focus-visible
  button.addEventListener("focus", () => {
    if (button.matches(":focus-visible")) button.style.outline = FOCUS;
  });
  button.addEventListener("blur", () => (button.style.outline = ""));
  button.style.outlineOffset = "2px";
  host.attachShadow({ mode: "open" }).append(button);
  return host;
}

/** Shows the badge whenever no panel is on the page, until `ended` */
export function showBadge(permission: "read" | "control", kill: () => void, ended: AbortSignal): void {
  let badge: HTMLElement | undefined;
  const update = (): void => {
    const wanted = !ended.aborted && !document.querySelector(PANEL);
    if (wanted && !badge?.isConnected) {
      badge = makeBadge(permission, kill);
      document.body.append(badge);
      fade(badge, 1);
    } else if (!wanted && badge) {
      const old = badge;
      badge = undefined;
      old.inert = true;
      fade(old, 0, () => old.remove());
    }
  };
  const start = (): void => {
    if (ended.aborted) return;
    const observer = new MutationObserver(update);
    observer.observe(document.body, { childList: true });
    ended.addEventListener("abort", () => {
      observer.disconnect();
      update();
    });
    update();
  };
  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start, { once: true, signal: ended });
}
