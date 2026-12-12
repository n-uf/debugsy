import * as React from "react";

/**
 * React's exports as a plain object. `captureOwnerStack` exists in React 19.1+ development builds only, and a
 * bundler that sees the name read off the import warns about a missing export everywhere else.
 */
const react: Record<string, unknown> = { ...React };

/**
 * The stack of the components that created the one React is working on, or undefined where React has none: older
 * or production builds, and any moment React isn't rendering or reporting. So call it inside the console call or
 * the error event, never later.
 */
export function readOwnerStack(): string | undefined {
  const capture = react.captureOwnerStack;
  if (typeof capture !== "function") return undefined;
  try {
    const stack: unknown = capture();
    return typeof stack === "string" && stack !== "" ? stack : undefined;
  } catch {
    return undefined; // reading it must never break the page's console call
  }
}
