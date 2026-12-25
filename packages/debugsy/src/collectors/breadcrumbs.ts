import { currentStore } from "../kernel/page";
import { cleanText, hidesValues } from "../kernel/snapshot";
import type { Breadcrumb } from "../kernel/types";

const MAX_BREADCRUMBS = 50;

function add(type: Breadcrumb["type"], target: string): void {
  const s = currentStore();
  if (s.stopped) return;
  const trail = (s.breadcrumbs ??= []);
  trail.push({ ts: Date.now(), type, target: cleanText(target, s.config) });
  if (trail.length > MAX_BREADCRUMBS) trail.shift();
}

/** `button#save[data-testid=save]`: what the app calls the element, never its text. Ids are values, hidden like them. */
function describe(target: EventTarget | null): string {
  if (!(target instanceof Element)) return "document";
  const element = target.closest("button, a, input, select, textarea, label, [role]") ?? target;
  const name = element.tagName.toLowerCase();
  const role = element.getAttribute("role");
  const testId = element.getAttribute("data-testid");
  const plain = `${name}${role ? `[role=${role}]` : ""}`;
  if (hidesValues(currentStore().config)) return plain;
  return `${plain}${element.id ? `#${element.id}` : ""}${testId ? `[data-testid=${testId}]` : ""}`;
}

function describeAddress(address: string): string {
  if (hidesValues(currentStore().config)) return "address hidden";
  try {
    const { pathname, search, hash } = new URL(address, location.href);
    return pathname + search + hash;
  } catch {
    return "";
  }
}

/**
 * Keeps the user's last clicks and navigations; each error logged takes the last five along. It only listens: no
 * event is stopped and no function replaced. Returns the call that ends it.
 */
export function breadcrumbsCollector(): () => void {
  if (typeof window === "undefined") return () => {};
  const stop = new AbortController();
  const options = { capture: true, passive: true, signal: stop.signal };
  window.addEventListener("click", (event) => add("click", describe(event.target)), options);

  // The Navigation API hears `pushState` too, which nothing else does short of patching it
  const { navigation } = window as { navigation?: EventTarget };
  if (navigation) {
    navigation.addEventListener(
      "navigate",
      (event) => add("navigation", describeAddress((event as Event & { destination?: { url?: string } }).destination?.url ?? "")),
      options,
    );
  } else {
    for (const type of ["popstate", "hashchange"]) {
      window.addEventListener(type, () => add("navigation", describeAddress(location.href)), options);
    }
  }
  return () => stop.abort();
}
