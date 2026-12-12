/**
 * The data `useWhyDidYouUpdate` logs, for what reads the log (the panel's diff view, the agent tools). Library
 * internal: not exported from `index.ts` or `core.ts`.
 */
import type { ValueVerdict } from "./value-verdict";

/** Tags of the `dependencies` lines whose data is a `ChangeRecord` */
export const CHANGE_TAG = "dep-change";
export const NO_CHANGE_TAG = "no-prop-change";
/** Tag of the line that follows a change whose every value is equal by value (it has no data) */
export const AVOIDABLE_TAG = "avoidable";

/** One key of the object passed to the hook, over the renders the record covers */
export interface RecordedChange {
  /** The value before the first change */
  from: unknown;
  /** The value after the last change */
  to: unknown;
  /** `same` only if every one of the changes was equal by value */
  verdict: ValueVerdict;
  tracking: {
    /** The key's changes so far, under this component name */
    count: number;
    isFrequent: boolean;
    isStable: boolean;
    changeType: "function" | "object" | "primitive";
  };
}

/**
 * - On a `dep-change` line: the keys that changed, and how many renders changed any.
 * - On a `no-prop-change` line: no keys, and the renders that came with none changed.
 */
export interface ChangeRecord {
  /** The name given to `useWhyDidYouUpdate` */
  component: string;
  renders: number;
  changes: Record<string, RecordedChange>;
}

/** Whether a log entry's data is a `ChangeRecord` */
export function isChangeRecord(data: unknown): data is ChangeRecord {
  if (typeof data !== "object" || data === null) return false;
  const { component, renders, changes } = data as Partial<ChangeRecord>;
  return (
    typeof component === "string" &&
    typeof renders === "number" &&
    typeof changes === "object" &&
    changes !== null &&
    // An app may log data of its own with these three names
    Object.values(changes).every((c) => typeof c === "object" && c !== null && "verdict" in c)
  );
}
