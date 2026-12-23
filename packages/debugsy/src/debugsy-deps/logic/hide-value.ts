/**
 * What a production build writes in place of a value passed to `useWhyDidYouUpdate`: one label that names the
 * kind of the value and nothing of its content. A page can switch the `dependencies` point on with
 * `?debug=dependencies`, so the lines it writes must not carry the app's data.
 *
 * Only these labels exist: `‹string›`, `‹number›`, `‹bigint›`, `‹boolean›`, `‹symbol›`, `‹function›`, `‹null›`,
 * `‹undefined›`, `‹object›`, `‹date›`, `‹map›`, `‹set›`, `‹promise›`, `‹element›` and `‹array of N›` (N is the
 * length). No keys, no length of a string, no class name: a class name can be minified or carry data.
 *
 * No getter is run, and nothing is thrown, whatever the app passes.
 */
import { isDevelopment } from "../../shared/dev-mode";

const ELEMENT_TYPES: ReadonlySet<unknown> = new Set([
  Symbol.for("react.transitional.element"),
  Symbol.for("react.element"),
]);

/** The label of a value */
export function hideValue(value: unknown): string {
  if (value === null) return "‹null›";
  const type = typeof value;
  if (type !== "object") return `‹${type}›`; // string, number, bigint, boolean, symbol, function, undefined
  try {
    const marker = Object.getOwnPropertyDescriptor(value, "$$typeof")?.value; // a getter isn't run
    if (ELEMENT_TYPES.has(marker)) return "‹element›";
    if (Array.isArray(value)) return `‹array of ${value.length}›`;
    if (value instanceof Date) return "‹date›";
    if (value instanceof Map) return "‹map›";
    if (value instanceof Set) return "‹set›";
    if (value instanceof Promise) return "‹promise›";
  } catch {
    // a proxy's trap threw
  }
  return "‹object›";
}

/** What a log line may carry for a value: the value itself in development, its label in a production build */
export function shownValue(value: unknown): unknown {
  return isDevelopment() ? value : hideValue(value);
}
