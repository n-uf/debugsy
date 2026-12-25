import { currentStore } from "../kernel/page";
import { redactText } from "../kernel/redact";
import { snapshot } from "../kernel/snapshot";
import type { DebugValue, SnapshotOptions } from "../kernel/types";

/** The redacted plain-JSON copy debugsy would store for a value, by the current settings */
export function snapshotValue(value: unknown, options?: SnapshotOptions): DebugValue {
  return snapshot(value, { ...currentStore().config, ...options });
}

/** Scrubs what looks like a secret from a text, by the current settings */
export const redactString = (text: string): string => redactText(text, currentStore().config);
