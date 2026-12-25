/**
 * Step 1: what changed, decided on the raw values before anything is hidden, so the answer is the same in every
 * environment. Descriptors only: no getter runs.
 */
import { collectionOf, descriptor, own, sizeOf } from "../kernel/read";
import { cleanText, kindOf, snapshot } from "../kernel/snapshot";
import type { ChangeRecord, ChangeVerdict, DebugsyConfig } from "../kernel/types";

const MAX_DEPTH = 4;
const MAX_KEYS = 64;
const MAX_PAIRS = 500;
const MAX_CHANGES = 50;

/** Null when nothing changed. A pair that can't be compared in full, for whatever reason, is never called equal. */
export function computeChangeVerdict(prev: unknown, next: unknown): ChangeVerdict | null {
  if (Object.is(prev, next)) return null;
  const kind = kindOf(prev);
  if (kind !== kindOf(next)) return "type-changed";
  if (kind === "function") return "fn-recreated";
  try {
    if (sameContent(prev, next)) return "equal-recreated";
  } catch {
    // past a limit, an accessor, a class that may hide state, or a Proxy that threw
  }
  return "value-changed";
}

/**
 * What changed between two sets of named values, each side copied and redacted by its own name.
 */
export function diffRecords(prev: object, next: object, config: DebugsyConfig): ChangeRecord[] {
  const changes: ChangeRecord[] = [];
  /** For an accessor, its function stands in */
  const valueOf = (found: PropertyDescriptor): unknown => found.get ?? found.value;
  try {
    for (const key of new Set([...Object.keys(prev), ...Object.keys(next)])) {
      const from = descriptor(prev, key);
      const to = descriptor(next, key);
      const verdict = !from ? "added" : !to ? "removed" : computeChangeVerdict(valueOf(from), valueOf(to));
      if (verdict && changes.length < MAX_CHANGES) {
        changes.push({
          key: cleanText(key, config),
          verdict,
          ...(from && { from: snapshot(valueOf(from), config, key) }),
          ...(to && { to: snapshot(valueOf(to), config, key) }),
        });
      }
    }
  } catch {
    // a Proxy that threw: what was read so far counts
  }
  return changes;
}

function sameContent(a: unknown, b: unknown): boolean {
  /** Pairs already being compared: a cycle is equal when it closes on the same pair */
  const seen = new Map<unknown, unknown>();
  let pairs = 0;

  const same = (x: unknown, y: unknown, depth: number): boolean => {
    if (Object.is(x, y)) return true;
    // Two different functions stay different: below, only plain data is certain
    if (Object(x) !== x || Object(y) !== y) return false;
    if (seen.has(x)) return seen.get(x) === y;
    seen.set(x, y);
    if (depth > MAX_DEPTH || Object.getPrototypeOf(x) !== Object.getPrototypeOf(y)) return false;
    const p = contentOf(x as object, x as object);
    const q = contentOf(y as object, x as object);
    pairs += p.length;
    return pairs <= MAX_PAIRS && p.length === q.length && p.every((value, i) => same(value, q[i], depth + 1));
  };
  return same(a, b, 0);
}

/** All there is to an object, in the order of `like`'s keys. Throws unless that is certain. */
function contentOf(object: object, like: object): unknown[] {
  if (object instanceof Date) return [Date.prototype.getTime.call(object)];
  const type = collectionOf(object);
  // In insertion order, as an iteration would give them
  if (type && sizeOf(type, object) <= MAX_PAIRS) return [...type.prototype.entries.call(object as never)].flat();
  const list = Array.isArray(object);
  const proto = Object.getPrototypeOf(object) as object | null;
  // Any class but these may keep state where no descriptor shows it
  if (list ? object.length > MAX_PAIRS : proto && Object.getPrototypeOf(proto)) throw new Error();
  // A React element is what it renders; its owner and debug fields differ every time
  const element = own(object, "$$typeof");
  const keys: PropertyKey[] = element ? ["type", "key", "props"] : Reflect.ownKeys(like);
  if (!list && keys.length > MAX_KEYS) throw new Error();
  const values = keys.map((key) => {
    const found = descriptor(object, key);
    if (!found || found.get) throw new Error();
    return found.value as unknown;
  });
  return [element || Reflect.ownKeys(object).length, ...values];
}
