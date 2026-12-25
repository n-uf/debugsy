import { guard } from "../kernel/env";
import { currentStore } from "../kernel/page";
import { kindOf } from "../kernel/snapshot";
import { emit, isEnabled } from "../kernel/store";
import type { DebugsyInstance, DebugsyStore, ExternalStoreAdapter } from "../kernel/types";
import { diffRecords } from "./verdict";

/** A state's named fields; one that has none is a single nameless one */
const fieldsOf = (state: unknown): object => (kindOf(state) === "object" ? (state as object) : { "": state });

/** Records each change of an external store in the store `get` names at that moment */
export function follow<TState>(get: () => DebugsyStore, adapter: ExternalStoreAdapter<TState>): () => void {
  const read = (): unknown => {
    const state = adapter.getSnapshot();
    return adapter.select ? adapter.select(state) : state;
  };
  let prev: unknown;
  void guard(() => void (prev = read()));
  return adapter.subscribe(() =>
    guard(() => {
      const before = prev;
      const after = (prev = read());
      const s = get();
      const { name, point = "system:stores" } = adapter;
      if (!isEnabled(s, point)) return;
      const changes = diffRecords(fieldsOf(before), fieldsOf(after), s.config);
      if (changes.length) emit(s, { kind: "store", point, level: "debug", message: name, store: name, changes });
    }),
  );
}

/** Records what changes in an external store. Returns the call that stops. */
export const attachStore: DebugsyInstance["attachStore"] = (adapter) => follow(currentStore, adapter);
