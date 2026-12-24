import { useCallback, useEffect, useState } from "react";

export interface SmartClearOptions {
  readonly isPaused: boolean;
  /** False while scrolled away from the newest events */
  readonly isFollowing: boolean;
  /** Empties the log itself. A frozen snapshot on screen has to survive it. */
  onClearStorage(): void;
  /** Lets go of every frozen snapshot, paused or scrolled away, and follows the log again */
  onResume(): void;
  /** How long the second press is waited for. Default 3000 */
  readonly resetMs?: number;
}

/** What a press did, for the readout */
export type ClearStep = "cleared" | "kept-snapshot" | "resumed";

export interface SmartClear {
  handleClear(): ClearStep;
  /** The log is empty and the snapshot still shows: the next press drops that too */
  readonly confirming: boolean;
}

/**
 * Clear in one press on a live log. Where a snapshot shows, the first press empties the log behind it and the second
 * one drops the snapshot, so what is being read never goes by surprise.
 */
export function useSmartClear(options: SmartClearOptions): SmartClear {
  const { isPaused, isFollowing, onClearStorage, onResume, resetMs = 3000 } = options;
  const live = isFollowing && !isPaused;
  const [confirming, setConfirming] = useState(false);
  // Resumed some other way: there is no snapshot left to ask about
  if (confirming && live) setConfirming(false);

  useEffect(() => {
    if (!confirming) return;
    const timer = setTimeout(() => setConfirming(false), resetMs);
    return () => clearTimeout(timer);
  }, [confirming, resetMs]);

  const handleClear = useCallback((): ClearStep => {
    if (confirming) {
      setConfirming(false);
      onResume();
      return "resumed";
    }
    onClearStorage();
    if (live) return "cleared";
    setConfirming(true);
    return "kept-snapshot";
  }, [confirming, live, onClearStorage, onResume]);

  return { handleClear, confirming };
}
