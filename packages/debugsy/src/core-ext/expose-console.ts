import { dsy } from "../kernel/api";
import { revealsValues } from "../kernel/env";
import type { DebugsyGlobal } from "../kernel/types";

/**
 * Puts `debugsy` on the page's console, or takes it off. Without an argument, in development and test only: a live
 * site shouldn't offer its log to every visitor.
 */
export function exposeConsole(on: boolean = revealsValues()): void {
  if (typeof window !== "undefined") (window as { debugsy?: DebugsyGlobal }).debugsy = on ? dsy : undefined;
}
