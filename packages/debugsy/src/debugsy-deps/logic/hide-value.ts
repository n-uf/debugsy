/**
 * What `useWhyDidYouUpdate` writes in place of a value passed to it, everywhere but in development and tests: one
 * label that names the kind of the value and nothing of its content. A page can switch the `dependencies` point on
 * with `?debug=dependencies`, so the lines it writes must not carry the app's data.
 *
 * Only these labels exist: `‹string›`, `‹number›`, `‹bigint›`, `‹boolean›`, `‹symbol›`, `‹function›`, `‹null›`,
 * `‹undefined›`, `‹object›`, `‹date›`, `‹map›`, `‹set›`, `‹promise›`, `‹element›` and `‹array of N›` (N is the
 * length). No keys, no length of a string, no class name: a class name can be minified or carry data.
 *
 * The value's getters and `toString` are not called; a Proxy's traps do run. Nothing is thrown, whatever the app
 * passes.
 */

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
    if (Array.isArray(value)) {
      const n = value.length; // a Proxy of an array may answer anything here
      return Number.isSafeInteger(n) && n >= 0 ? `‹array of ${n}›` : "‹object›";
    }
    if (value instanceof Date) return "‹date›";
    if (value instanceof Map) return "‹map›";
    if (value instanceof Set) return "‹set›";
    if (value instanceof Promise) return "‹promise›";
  } catch {
    // a proxy's trap threw
  }
  return "‹object›";
}

/**
 * Whether a log line may carry values: only when `NODE_ENV` says "development" or "test". Stricter than
 * `isDevelopment()`: a "staging" or unset one hides too, as does a page with no `process` at all.
 */
export function showsValues(): boolean {
  try {
    const env = process.env.NODE_ENV; // bundlers replace this expression at build time
    return env === "development" || env === "test";
  } catch {
    return false; // no bundler-provided process.env
  }
}

/** What a log line may carry for a value: the value itself, or its label where values aren't shown */
export function shownValue(value: unknown): unknown {
  return showsValues() ? value : hideValue(value);
}
