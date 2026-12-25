/**
 * The page's log, by the store's own functions. The shell takes these few and not `dsy`, whose spans and module
 * handles it has no use for; what is loaded later uses `dsy`.
 */
import { currentStore } from "../kernel/page";
import { clear, runtimeSnapshot } from "../kernel/store";
import type { RuntimeSnapshot } from "../kernel/types";

export const readLog = (): RuntimeSnapshot => runtimeSnapshot(currentStore());
export const clearLog = (): void => clear(currentStore());

export function watchLog(listener: () => void): () => void {
  const { subscribers } = currentStore();
  subscribers.add(listener);
  return () => void subscribers.delete(listener);
}
