/** `all` is `*`, and a bare module name is all of its points */
export const normalizePattern = (pattern: string): string =>
  pattern === "all" ? "*" : /[:*]/.test(pattern) ? pattern : `${pattern}:*`;

/** One point (`auth:session`), or every one that starts the same (`auth:*`, `*`) */
export function matches(pattern: string, id: string): boolean {
  const p = normalizePattern(pattern);
  return p.endsWith("*") ? id.startsWith(p.slice(0, -1)) : p === id;
}
