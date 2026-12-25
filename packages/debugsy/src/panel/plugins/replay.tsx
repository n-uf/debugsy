/**
 * `.debugsy.json` files: the log saved as one, and one read back into the panel, dropped on it or picked in the
 * settings. The app's log is never touched.
 */
import type { ReactElement } from "react";
import { exportTrace, parseTrace } from "../../core-ext/trace";
import type { DebugsyTrace, MarkStamp, RuntimeSnapshot } from "../../kernel/types";
import { usePresence } from "../../ui-react/hooks";
import { Notice, Word } from "../controls";
import { counted } from "../format";
import { useModel, useView } from "../hooks";
import { readLog } from "../log";
import type { PanelModel } from "../model";

export const MAX_TRACE_BYTES = 10 * 1024 * 1024;
export const MAX_TRACE_EVENTS = 20_000;

const fail = (why: string): never => {
  throw new Error(why);
};

const count = (value: unknown): number => (Number.isFinite(value) ? Math.max(0, value as number) : 0);

function markOf(mark: unknown): MarkStamp[] {
  const { markId, seq, total, errors, renders } = (mark ?? {}) as MarkStamp;
  return typeof markId === "string" && [seq, total, errors, renders].every(Number.isFinite) ? [{ markId, seq, total, errors, renders }] : [];
}

/**
 * The file's text as a snapshot. Throws with what is wrong, in a few words. The file is anybody's: `parseTrace` lets in
 * only events whose every field is of its kind, and no key that reaches a prototype; around them only the numbers and
 * marks that say what the file may have lost are taken over. `Date` has to be able to say every time in it.
 */
export function parseReplay(json: string): RuntimeSnapshot {
  let all: unknown;
  try {
    all = (JSON.parse(json) as { readonly events?: unknown } | null)?.events;
  } catch {
    fail("it isn't JSON");
  }
  // Before each of them is looked through
  if (Array.isArray(all) && all.length > MAX_TRACE_EVENTS) fail(`more than ${MAX_TRACE_EVENTS} events`);
  let trace: DebugsyTrace;
  try {
    trace = parseTrace(json);
  } catch {
    return fail("not a debugsy v2 trace");
  }
  const isTime = ({ ts }: { readonly ts: number }): boolean => Math.abs(ts) <= 8.64e15;
  // An error's user actions have times of their own
  const events = trace.events.filter((event) => isTime(event) && (event.kind !== "error" || (event.breadcrumbs ?? []).every(isTime)));
  const unreadable = (all as unknown[]).length - events.length;
  // A file of nothing but broken lines is none
  if (!events.length && unreadable) fail("none of its events can be read");
  return {
    schemaVersion: 2,
    bootEpoch: String(trace.bootEpoch),
    tabId: "",
    revision: 0,
    nextSeq: Math.max(count(trace.nextSeq), (events.at(-1)?.seq ?? 0) + 1),
    oldestSeq: count(trace.oldestSeq) || (events[0]?.seq ?? 1),
    evictedCount: count(trace.evictedCount),
    clearedBeforeSeq: count(trace.clearedBeforeSeq),
    // Of the file's own events: what the log had lost before it was saved is in the numbers above
    droppedCount: unreadable,
    events,
    modules: {},
    activation: { mode: "selective", patterns: [], excluded: [] },
    marks: Array.isArray(trace.marks) ? trace.marks.flatMap(markOf) : [],
  };
}

/** Shows a trace file in the panel, or says in the tray why not */
export async function importTrace(model: PanelModel, file: File): Promise<void> {
  try {
    if (file.size > MAX_TRACE_BYTES) fail("it is over 10 MB");
    const trace = parseReplay(await file.text());
    const { droppedCount: dropped } = trace;
    const { tab } = model.get();
    model.set({ replay: { name: file.name, trace }, frozen: null, picking: false, tab: tab === "help" ? "stream" : tab });
    model.setMode("full");
    const without = dropped ? `, without ${counted(dropped, "event")} that can't be read` : "";
    model.note(`Viewing ${file.name}${without}`, { tone: dropped ? "warn" : "ok" });
  } catch (error) {
    model.note(`Trace not imported: ${(error as Error).message}`, { tone: "warn" });
  }
}

/** Hands the browser the whole log as a file. Returns its name. */
export function downloadTrace(): string {
  const name = `${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}.debugsy.json`;
  const url = URL.createObjectURL(new Blob([exportTrace()], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  // Some browsers follow a link only while it is in the page
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return name;
}

/** Says that what is below is a file, not the app's log, on every view, and is the way back */
function Banner(): ReactElement | null {
  const model = useModel();
  const { replay } = useView();
  const [last] = usePresence(replay, null, 180);
  // One file after another changes the words in place; only the way out folds
  const held = replay ?? last;
  const leaving = !replay;
  if (!held) return null;
  return (
    <div className="dbg-fold" data-leaving={leaving || undefined} inert={leaving}>
      <div>
        <Notice
          tone="led"
          className="dbg-replay"
          actions={
            <Word
              tone="led"
              hint="Back to the app's own log"
              onClick={(event) => {
                // This word goes away: the panel keeps the focus, and with it its keys
                event.currentTarget.closest<HTMLElement>(".dbg-chassis")?.focus({ preventScroll: true });
                model.set({ replay: null, live: readLog() });
              }}
            >
              Exit replay
            </Word>
          }
        >
          Viewing trace ({held.name}, {counted(held.trace.events.length, "event")})
        </Notice>
      </div>
    </div>
  );
}

export const views = { banner: Banner };
