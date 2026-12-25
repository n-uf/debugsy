/**
 * `captureReactWarnings(true)`: React's own development warnings go to `system:react`, and the page's uncaught
 * errors and unhandled rejections to `system:errors`.
 *
 * React reports through `console.error`, so that is wrapped while this is on: the original always runs first, with
 * the same arguments. Only calls whose text is one of React's known warnings are read; no argument is serialised.
 */
import { own } from "../kernel/read";
import { recordError, recordProblem } from "./errors";
import { reactStore, type ReactStore } from "./state";

/** What React 19 says, by the words that don't change with the component */
const WARNINGS: readonly (readonly [kind: string, words: RegExp])[] = [
  ["update-while-rendering", /Cannot update a component|Cannot update during an existing state transition/],
  ["too-many-re-renders", /Too many re-renders/],
  ["max-update-depth", /Maximum update depth exceeded/],
  ["hydration-mismatch", /hydrat(ed|ion|ing)\b.*(match|mismatch|fail)|(server|client) rendered (HTML|text)/is],
  ["missing-key", /should have a unique "key" prop|two children with the same key/],
  ["hook-order", /change in the order of Hooks|Rendered (more|fewer) hooks/],
  ["invalid-hook-call", /Invalid hook call|Do not call Hooks inside/],
  ["effect-deps", /changed size between renders|received a final argument/],
  ["unstable-snapshot", /getSnapshot should be cached/],
  ["not-wrapped-in-act", /not wrapped in act\(/],
  ["dom-nesting", /cannot be a (descendant|child) of|cannot contain a nested/],
  ["unknown-prop", /does not recognize the|Invalid DOM property|Unknown event handler property|non-boolean attribute/],
  ["controlled-input", /changing an? (un)?controlled input|without an `onChange` handler/],
  ["invalid-child", /not valid as a React child|Functions are not valid/],
  ["invalid-element-type", /type is invalid/],
  ["async-client-component", /async Client Component/],
  ["ref-in-render", /Accessing element\.ref|is not a prop\. Trying to access it/],
  ["root-misuse", /createRoot\(\)|hydrateRoot\(\)|on a container that/],
];

/** Fills in `%s` and drops the styles of `%c`. An object is its tag only: none of its code runs. */
export function formatWarning(args: readonly unknown[]): string {
  const [first, ...rest] = args;
  if (typeof first !== "string") return "";
  return first.replace(/%([sdifoOc])/g, (_match, kind: string) => {
    const value = rest.shift();
    if (kind === "c") return "";
    if (value instanceof Object) return typeof value === "function" ? "function" : "object";
    return String(value);
  });
}

function onConsoleError(args: readonly unknown[]): void {
  const [format] = args;
  // A boundary's report: the error itself is among the arguments
  if (typeof format !== "string") return;
  const kind = WARNINGS.find(([, words]) => words.test(format))?.[0];
  if (kind) recordProblem(kind, formatWarning(args), {});
}

function install(s: ReactStore): () => void {
  const original = console.error;
  let on = true;
  const wrapped = function (this: unknown, ...args: unknown[]): void {
    Reflect.apply(original, this ?? console, args);
    if (!on || s.echoing) return;
    try {
      onConsoleError(args);
    } catch {
      // reading a warning must never break the page
    }
  };
  console.error = wrapped;
  const onError = (event: ErrorEvent): void => recordError("window", event.error ?? event.message);
  const onRejection = (event: PromiseRejectionEvent): void => recordError("rejection", event.reason);
  if (typeof window !== "undefined") {
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
  }
  return () => {
    on = false;
    // Someone may have wrapped ours since: then it stays, and only passes on
    if (own(console, "error") === wrapped) console.error = original;
    if (typeof window !== "undefined") {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    }
  };
}

function capture(on: boolean): void {
  const s = reactStore();
  // One wrapper per page, whichever copy of debugsy put it there
  if (on) s.restoreConsole ??= install(s);
  else {
    s.restoreConsole?.();
    s.restoreConsole = undefined;
  }
}

/** Turns the capture of React's warnings and the page's uncaught errors on or off. Development only. */
export const captureReactWarnings: typeof capture = process.env.NODE_ENV === "production" ? () => {} : capture;
