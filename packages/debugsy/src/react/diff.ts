/**
 * What differs between two stored values. Works on `DebugValue`s, the redacted copies in the log, never on the app's
 * own values, so whatever it returns is as safe to show as the log itself.
 */
import { now } from "../core/env";
import type { ChangeRecord, DebugValue } from "../core/types";

const MAX_ENTRIES = 20;
const BUDGET_MS = 4;
/** Bytes of a buffer that a stored copy holds */
const PREVIEW_BYTES = 16;

type Tagged = Extract<DebugValue, { readonly $t: string }>;
type Kind = Tagged["$t"];
/** The members that can have one of these tags. `Extract` would miss those that share a member, as arrays and Sets do */
type Of<K extends Kind, T = Tagged> = T extends Tagged ? ([K & T["$t"]] extends [never] ? never : T) : never;

const tagged = (value: DebugValue | undefined): Tagged | undefined =>
  typeof value === "object" && value !== null ? value : undefined;

const isA = <K extends Kind>(value: DebugValue | undefined, ...kinds: K[]): value is Of<K> =>
  (kinds as string[]).includes(tagged(value)?.$t ?? "");

/** `string`, `object`, `Map`…: the same word for a value, its cut copy and the label of a hidden one */
export function kindOfValue(value: DebugValue | undefined): string {
  if (value === undefined) return "nothing";
  if (value === null) return "null";
  if (typeof value !== "object") return typeof value;
  if (value.$t === "hidden" || value.$t === "cut") return value.shape.replace(/\(.*/, "");
  return value.$t === "map" ? "Map" : value.$t === "set" ? "Set" : value.$t;
}

// =============================================================================
// Are two copies the same?
// =============================================================================

/** The values a value holds */
function childrenOf(value: DebugValue): readonly DebugValue[] {
  if (isA(value, "array", "set")) return value.items;
  if (isA(value, "map")) return value.entries.flat();
  if (isA(value, "object")) return value.entries.map(([, child]) => child);
  return isA(value, "error") && value.cause !== undefined ? [value.cause] : [];
}

/** Finds what a `ref` stands for in its own snapshot. The index is made for the first one asked. */
function referencesIn(root: DebugValue): (value: DebugValue) => DebugValue {
  let index: Map<number, DebugValue> | undefined;
  return (value) => {
    if (!isA(value, "ref")) return value;
    if (!index) {
      index = new Map();
      const open = [root];
      for (let at = open.pop(); at !== undefined; at = open.pop()) {
        const it = tagged(at);
        if (it && it.$t !== "ref" && "id" in it) index.set(it.id, it);
        open.push(...childrenOf(at));
      }
    }
    return index.get(value.id) ?? value;
  };
}

/** `unknown`: nothing differs, but the copies don't hold enough to call them equal */
type Sameness = "same" | "different" | "unknown";

/** Compares parts of two snapshots. An `id` only counts objects as they were met, so it says nothing by itself. */
function comparer(from: DebugValue, to: DebugValue): (a: DebugValue, b: DebugValue) => Sameness {
  const resolveFrom = referencesIn(from);
  const resolveTo = referencesIn(to);

  return (first, second) => {
    /** Pairs met already. One pair that differs settles the whole, so the others may count as equal meanwhile */
    const met = new Set<string>();
    let unknown = false;

    const same = (x: DebugValue, y: DebugValue): boolean => {
      const [a, b] = [tagged(resolveFrom(x)), tagged(resolveTo(y))];
      if (!a || !b) return a === b && x === y;
      if (a.$t !== b.$t) return false;
      if ("id" in a && "id" in b) {
        const pair = `${a.id}:${b.id}`;
        if (met.has(pair)) return true;
        met.add(pair);
      }
      const [p, q] = [childrenOf(a), childrenOf(b)];
      if (p.length !== q.length || !p.every((child, i) => same(child, q[i]!))) return false;
      if ("size" in a) {
        if (a.size !== (b as typeof a).size) return false;
        if (a.size > shownIn(a)) unknown = true;
      }
      switch (a.$t) {
        case "object": {
          const other = b as typeof a;
          return a.name === other.name && a.entries.every(([key], i) => key === other.entries[i]![0]);
        }
        case "array":
        case "set":
        case "map":
        case "undefined":
          return true;
        case "error":
          return a.name === (b as typeof a).name && a.message === (b as typeof a).message && a.stack === (b as typeof a).stack;
        case "number":
        case "bigint":
        case "symbol":
        case "date":
        case "regexp":
          return a.v === (b as typeof a).v;
        case "bytes":
          if (a.byteLength > PREVIEW_BYTES) unknown = true;
          return JSON.stringify(a) === JSON.stringify(b);
        default:
          // A label, not the value: two alike may stand for different ones
          unknown = true;
          return JSON.stringify(a) === JSON.stringify(b);
      }
    };
    return !same(first, second) ? "different" : unknown ? "unknown" : "same";
  };
}

/** How many of its entries a copy holds */
const shownIn = (value: Of<"array" | "set" | "map" | "object">): number =>
  "items" in value ? value.items.length : value.entries.length;

// =============================================================================
// diffDebugValues
// =============================================================================

export interface DiffEntry {
  /** The field, `[index]` or Map key; for a Set the item itself; empty when the whole value differs */
  readonly key: string;
  readonly kind: "added" | "removed" | "changed";
  readonly from?: DebugValue;
  readonly to?: DebugValue;
}

export interface DiffResult {
  readonly entries: readonly DiffEntry[];
  /** `+2 -1 ~3`, counted before the cap on `entries`; else `no changes`, `hidden` or `redacted` */
  readonly summary: string;
  /** Not in `entries`: past the cap or the time limit, or missing from the stored copies */
  readonly truncated: number;
  /** Look the same, but a stored copy can't prove it: functions, and what was cut or hidden */
  readonly unknown: number;
  /** Set when a side isn't there to compare */
  readonly hidden?: "hidden" | "redacted";
}

export interface DiffOptions {
  /** Default 20 */
  readonly maxEntries?: number;
  /** Default 4 */
  readonly budgetMs?: number;
}

/** A Map's key or a Set's item in a few characters */
function brief(value: DebugValue): string {
  if (typeof value === "string") return value;
  const it = tagged(value);
  if (!it) return String(value);
  if ("v" in it) return it.v;
  if ("name" in it && it.name) return it.name;
  return "size" in it ? `${kindOfValue(it)}(${it.size})` : kindOfValue(it);
}

interface Pair {
  readonly key: string;
  readonly from?: DebugValue;
  readonly to?: DebugValue;
}

type Same = ReturnType<typeof comparer>;

/** The entries of both sides, matched up. `from` or `to` is missing where that side has none. */
function* pairsOf(from: Tagged, to: Tagged, same: Same): Generator<Pair> {
  if (isA(from, "object") && isA(to, "object")) {
    const [before, after] = [new Map(from.entries), new Map(to.entries)];
    for (const key of new Set([...before.keys(), ...after.keys()])) yield { key, from: before.get(key), to: after.get(key) };
  } else if (isA(from, "array") && isA(to, "array")) {
    const length = Math.max(from.items.length, to.items.length);
    for (let i = 0; i < length; i++) yield { key: `[${i}]`, from: from.items[i], to: to.items[i] };
  } else if (isA(from, "map") && isA(to, "map")) {
    const left = [...to.entries];
    for (const [key, value] of from.entries) {
      const at = left.findIndex(([other]) => same(key, other) !== "different");
      yield { key: brief(key), from: value, to: at < 0 ? undefined : left.splice(at, 1)[0]![1] };
    }
    for (const [key, value] of left) yield { key: brief(key), to: value };
  } else if (isA(from, "set") && isA(to, "set")) {
    const left = [...to.items];
    for (const item of from.items) {
      const at = left.findIndex((other) => same(item, other) !== "different");
      yield { key: brief(item), from: item, to: at < 0 ? undefined : left.splice(at, 1)[0] };
    }
    for (const item of left) yield { key: brief(item), to: item };
  }
}

const COLLECTIONS = ["object", "array", "map", "set"] as const;

function summarize(counts: Record<DiffEntry["kind"], number>): string {
  const parts = [
    counts.added && `+${counts.added}`,
    counts.removed && `-${counts.removed}`,
    counts.changed && `~${counts.changed}`,
  ];
  return parts.filter(Boolean).join(" ") || "no changes";
}

/**
 * The entries that differ between two stored values, one level deep: fields, items by index, Map entries by key and
 * Set items. Any other pair is one entry with an empty key. `undefined` stands for no value at all.
 */
export function diffDebugValues(
  from: DebugValue | undefined,
  to: DebugValue | undefined,
  { maxEntries = MAX_ENTRIES, budgetMs = BUDGET_MS }: DiffOptions = {},
): DiffResult {
  for (const hidden of ["redacted", "hidden"] as const) {
    if (isA(from, hidden) || isA(to, hidden)) return { entries: [], summary: hidden, truncated: 0, unknown: 0, hidden };
  }
  const deadline = now() + budgetMs;
  const entries: DiffEntry[] = [];
  const counts = { added: 0, removed: 0, changed: 0 };
  let truncated = 0;
  let unknown = 0;
  const add = (kind: DiffEntry["kind"], { key, from: before, to: after }: Pair): void => {
    counts[kind]++;
    if (entries.length >= maxEntries) truncated++;
    else entries.push({ key, kind, ...(before !== undefined && { from: before }), ...(after !== undefined && { to: after }) });
  };
  const finish = (): DiffResult => ({ entries, summary: summarize(counts), truncated, unknown });

  if (from === undefined || to === undefined) {
    if (from !== to) add(from === undefined ? "added" : "removed", { key: "", from, to });
    return finish();
  }
  const same = comparer(from, to);
  const compare = (pair: Pair, a: DebugValue, b: DebugValue): void => {
    const sameness = same(a, b);
    if (sameness === "different") add("changed", pair);
    else if (sameness === "unknown") unknown++;
  };

  const opened =
    isA(from, ...COLLECTIONS) && isA(to, ...COLLECTIONS) && from.$t === to.$t && ("name" in from && from.name) === ("name" in to && to.name);
  if (!opened) {
    compare({ key: "", from, to }, from, to);
    return finish();
  }

  // What a copy leaves out can't be told from what isn't there
  const cutFrom = from.size - shownIn(from);
  const cutTo = to.size - shownIn(to);
  truncated += Math.max(cutFrom, cutTo, 0);
  let late = false;
  for (const pair of pairsOf(from, to, same)) {
    late ||= now() >= deadline;
    if (late) truncated++;
    else if (pair.from === undefined) {
      if (cutFrom <= 0) add("added", pair);
    } else if (pair.to === undefined) {
      if (cutTo <= 0) add("removed", pair);
    } else compare(pair, pair.from, pair.to);
  }
  return finish();
}

// =============================================================================
// analyzeChangeDelta
// =============================================================================

export interface ChangeDelta {
  /** `reference`: made anew, with nothing known to differ in it. `hidden`: it changed, and the values don't show */
  readonly kind: "reference" | "size" | "content" | "type" | "hidden";
  /** A few characters: `+3 keys`, `-2 items`, `ref change (equal)`, `fn recreated`, `type changed` */
  readonly delta: string;
  /** Keys, items, characters or bytes more than before. Missing where either size isn't known */
  readonly sizeDelta?: number;
  /** Values more than before, nested ones included, as far as the copies hold them */
  readonly complexityDelta?: number;
  /** What it's worth looking at: a value that keeps changing first, then a big or repeated change */
  readonly impact: "low" | "medium" | "high";
}

const UNITS: Record<string, string> = {
  object: "key",
  array: "item",
  Set: "item",
  Map: "entry",
  string: "char",
  bytes: "byte",
};
/** Changes of one value, or values more or fewer in it, that make a change matter more */
const REPEATED = 3;
const LARGE = 20;
const HUGE = 100;

/** A value's size in the unit of its kind. A label tells it too: `array(3)`. */
function sizeOfValue(value: DebugValue | undefined): number | undefined {
  if (value === undefined) return 0;
  if (typeof value === "string") return value.length;
  const it = tagged(value);
  if (!it) return undefined;
  if (it.$t === "hidden" || it.$t === "cut") {
    const size = /\((\d+)\)$/.exec(it.shape)?.[1];
    return size === undefined ? undefined : Number(size);
  }
  return "size" in it ? it.size : it.$t === "string" ? it.length : it.$t === "bytes" ? it.byteLength : undefined;
}

/** How many values a copy holds, itself included */
function complexityOf(value: DebugValue | undefined): number | undefined {
  if (value === undefined) return 0;
  if (isA(value, "hidden", "redacted")) return undefined;
  let count = 0;
  const open: DebugValue[] = [value];
  for (let at = open.pop(); at !== undefined; at = open.pop()) {
    count++;
    open.push(...childrenOf(at));
  }
  return count;
}

const signed = (n: number): string => (n > 0 ? `+${n}` : String(n));

function sized(delta: number, unit: string): string {
  const plural = unit === "entry" ? "entries" : `${unit}s`;
  return `${signed(delta)} ${Math.abs(delta) === 1 ? unit : plural}`;
}

function describe(change: ChangeRecord, sizeDelta: number | undefined): Pick<ChangeDelta, "kind" | "delta"> {
  const { verdict, from, to } = change;
  // Decided on the app's own values as they changed, so these hold where the values are hidden too
  switch (verdict) {
    case "added":
    case "removed":
      return { kind: "content", delta: verdict };
    case "type-changed":
      return { kind: "type", delta: "type changed" };
    case "fn-recreated":
      return { kind: "reference", delta: "fn recreated" };
    case "equal-recreated":
      return { kind: "reference", delta: "ref change (equal)" };
  }
  const unit = UNITS[kindOfValue(to)];
  const size = sizeDelta && unit ? sized(sizeDelta, unit) : undefined;
  for (const hidden of ["redacted", "hidden"] as const) {
    if (isA(from, hidden) || isA(to, hidden)) return { kind: "hidden", delta: size ?? hidden };
  }
  if (size) return { kind: "size", delta: size };
  if (typeof from === "number" && typeof to === "number") {
    // To 12 digits: 0.1 + 0.2 is no news
    return { kind: "content", delta: signed(Number((to - from).toPrecision(12))) };
  }
  const { entries, summary } = diffDebugValues(from, to);
  return { kind: "content", delta: entries[0]?.key ? summary : "changed" };
}

/** One change in short, for a list. Reads the verdict and the stored copies; a function is never read as text. */
export function analyzeChangeDelta(change: ChangeRecord): ChangeDelta {
  const { verdict, from, to, count = 1, frequent } = change;
  const difference = (measure: (value: DebugValue | undefined) => number | undefined): number | undefined => {
    const [before, after] = [measure(from), measure(to)];
    return before === undefined || after === undefined ? undefined : after - before;
  };
  // Characters and keys don't subtract
  const comparable = from === undefined || to === undefined || kindOfValue(from) === kindOfValue(to);
  const sizeDelta = comparable ? difference(sizeOfValue) : undefined;
  const complexityDelta = difference(complexityOf);

  const weight = Math.max(Math.abs(complexityDelta ?? 0), UNITS[kindOfValue(to ?? from)] === "char" ? 0 : Math.abs(sizeDelta ?? 0));
  const isStructural = verdict === "type-changed" || verdict === "added" || verdict === "removed";
  return {
    ...describe(change, sizeDelta),
    ...(sizeDelta !== undefined && { sizeDelta }),
    ...(complexityDelta !== undefined && { complexityDelta }),
    impact:
      frequent || weight >= HUGE ? "high" : isStructural || count >= REPEATED || weight >= LARGE ? "medium" : "low",
  };
}
