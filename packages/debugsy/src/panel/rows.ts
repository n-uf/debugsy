/**
 * Which rows of a view are open. Each view tells which rows it has, and keeps its open ones while another is on screen.
 * The bar above them opens and closes all of the view on screen at once.
 */
import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState } from "react";
import type { RowKey } from "../ui-react/virtual-list";

export interface Rows {
  readonly expanded: ReadonlySet<RowKey>;
  readonly isEmpty: boolean;
  /** Every row there is now is open */
  readonly isAllOpen: boolean;
  onExpand(key: RowKey, open: boolean): void;
  toggleAll(): void;
  setKeys(keys: readonly RowKey[]): void;
}

export const RowsContext = createContext<Rows | null>(null);

/** For a view whose rows open. Keep `keys` the same list while it holds the same rows. */
export function useRows(keys: readonly RowKey[]): Rows {
  const rows = useContext(RowsContext);
  if (!rows) throw new Error("Outside the debugsy panel");
  const { setKeys } = rows;
  // Before the browser paints, so the bar never shows another view's count
  useLayoutEffect(() => setKeys(keys), [setKeys, keys]);
  return rows;
}

const NONE_OPEN: ReadonlySet<RowKey> = new Set();
const NO_KEYS: readonly RowKey[] = [];

interface RowSets {
  readonly source: unknown;
  readonly open: Readonly<Record<string, ReadonlySet<RowKey>>>;
  readonly keys: Readonly<Record<string, readonly RowKey[]>>;
}

/** Another `source`, a trace file or the app's log again, starts with all closed: its rows only share their numbers */
export function useRowSets(view: string, source: unknown): Rows {
  const [sets, setSets] = useState<RowSets>({ source, open: {}, keys: {} });
  if (sets.source !== source) setSets({ source, open: {}, keys: {} });
  const expanded = sets.open[view] ?? NONE_OPEN;
  const keys = sets.keys[view] ?? NO_KEYS;
  const isAllOpen = useMemo(() => keys.length > 0 && keys.every((key) => expanded.has(key)), [keys, expanded]);
  const change = (run: (open: Set<RowKey>) => void): void =>
    setSets((old) => {
      const next = new Set(old.open[view]);
      run(next);
      return { ...old, open: { ...old.open, [view]: next } };
    });
  return {
    expanded,
    isEmpty: keys.length === 0,
    isAllOpen,
    onExpand: (key, open) => change((next) => void (open ? next.add(key) : next.delete(key))),
    // Opening or closing all keeps what a filter hides as it was
    toggleAll: () => change((next) => keys.forEach((key) => (isAllOpen ? next.delete(key) : next.add(key)))),
    setKeys: useCallback((now) => setSets((old) => (old.keys[view] === now ? old : { ...old, keys: { ...old.keys, [view]: now } })), [view]),
  };
}
