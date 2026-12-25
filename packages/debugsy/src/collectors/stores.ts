/** Adapters for `attachStore`. They know the two libraries by shape only, so neither is a dependency. */
import type { ExternalStoreAdapter, PointId } from "../kernel/types";

export interface StoreAdapterOptions<TState> {
  readonly name: string;
  /** Default `system:stores` */
  readonly point?: PointId;
  /** The part to follow; default all of it */
  readonly select?: (state: TState) => unknown;
}

interface ZustandStore<TState> {
  getState(): TState;
  subscribe(listener: () => void): () => void;
}

/** `attachStore(zustandAdapter(useCart, { name: "cart" }))` */
export function zustandAdapter<TState>(
  store: ZustandStore<TState>,
  options: StoreAdapterOptions<TState>,
): ExternalStoreAdapter<TState> {
  return {
    ...options,
    getSnapshot: () => store.getState(),
    subscribe: (listener) => store.subscribe(listener),
  };
}

interface Query {
  readonly queryHash: string;
  readonly queryKey: readonly unknown[];
  readonly state: { readonly status: string; readonly fetchStatus?: string; readonly data?: unknown; readonly error?: unknown };
}

interface QueryClientLike {
  getQueryCache(): { getAll(): readonly Query[]; subscribe(listener: () => void): () => void };
}

export type QueryStates = Readonly<Record<string, Query["state"]>>;

/** A short stand-in for a query's hash, which spells out the values in its key */
function shortHash(text: string): string {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (Math.imul(hash, 31) + text.charCodeAt(i)) | 0;
  return (hash >>> 0).toString(36);
}

/**
 * `attachStore(tanStackQueryAdapter(queryClient))`: one field per query, named by the first part of its key and a
 * hash of the rest (`user#1x9k2`), so no name gives a value away.
 */
export function tanStackQueryAdapter(
  queryClient: QueryClientLike,
  options: Partial<StoreAdapterOptions<QueryStates>> = {},
): ExternalStoreAdapter<QueryStates> {
  const cache = queryClient.getQueryCache();
  /** One copy per state, which the library replaces at every change: a query that didn't change keeps its copy */
  const copies = new WeakMap<Query["state"], Query["state"]>();
  const copyOf = (state: Query["state"]): Query["state"] => {
    let copy = copies.get(state);
    if (!copy) {
      const { status, fetchStatus, data, error } = state;
      copies.set(state, (copy = { status, fetchStatus, data, error }));
    }
    return copy;
  };
  return {
    name: "queries",
    ...options,
    subscribe: (listener) => cache.subscribe(listener),
    getSnapshot: () =>
      Object.fromEntries(
        cache
          .getAll()
          .map(({ queryHash, queryKey: [first], state }) => [
            `${typeof first === "string" ? first : "query"}#${shortHash(queryHash)}`,
            copyOf(state),
          ]),
      ),
  };
}
