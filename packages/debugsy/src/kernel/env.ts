/** Whether values may show at all (layer B). An unset, unknown or unreadable `NODE_ENV` counts as production. */
export function revealsValues(): boolean {
  try {
    return process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test";
  } catch {
    return false; // no `process`, and no bundler that replaced it
  }
}

/** Points turned on by the build's environment. Each name is spelled out, because bundlers replace it as text. */
export function pointsFromEnv(): string {
  let points = "";
  try {
    points = process.env.NEXT_PUBLIC_DEBUGSY ?? "";
  } catch {
    // no `process`
  }
  return points || ((import.meta as unknown as { env?: Record<string, string> }).env?.VITE_DEBUGSY ?? "");
}

export const now = (): number => performance.now();

export const randomHex = (bytes: number): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (byte) => (byte + 256).toString(16).slice(1)).join("");

/** Runs the app's callback, at once: neither a throw nor a rejected promise gets out */
export async function guard(run: () => unknown): Promise<void> {
  try {
    await run();
  } catch {
    // debugging must never break the app
  }
}
