/**
 * Whether this is a development build: `process.env.NODE_ENV` isn't `"production"`, so an unset one counts as
 * development. Where the bundler provides no `process.env` at all, it counts as production, so nothing
 * development-only reaches a live page by accident. Bundlers replace `process.env.NODE_ENV` at build time, so the answer is fixed for a build.
 */
export function isDevelopment(): boolean {
  try {
    return process.env.NODE_ENV !== "production";
  } catch {
    return false; // no bundler-provided process.env
  }
}
