/**
 * Shows a `DebugValue` as it is stored. Closed, a value costs one short line; its children are made when it opens.
 */
import { type ReactElement, type ReactNode, useContext, useMemo, useState } from "react";
import { analyzeChangeDelta, childrenOf, diffDebugValues, type DiffResult } from "../inspect/diff";
import { isTagged, labelOf, previewOf } from "../inspect/text";
import type { ChangeRecord, DebugValue } from "../kernel/types";
import { copy } from "./actions";
import { nodeText } from "./copy";
import { ModelContext } from "./hooks";

/** The tags whose text says what they are; a few others have a shorter name than their own */
const PLAIN = /^(array|set|map|object)$/;
const SHORT: Readonly<Record<string, string>> = { undefined: "undef", number: "num", string: "cut", function: "fn", redacted: "secret" };

const typeOf = (value: DebugValue): string => (isTagged(value) ? value.$t : value === null ? "null" : typeof value);

export function ValueLabel({ value, preview }: { readonly value: DebugValue; readonly preview?: boolean }): ReactElement {
  const type = typeOf(value);
  return (
    <span className="dbg-value" data-type={type}>
      {isTagged(value) && !PLAIN.test(type) ? <span className="dbg-badge dbg-tag">{SHORT[type] ?? type}</span> : null}
      <span className="dbg-value-text dbg-full">{preview ? previewOf(value) : labelOf(value, 400)}</span>
    </span>
  );
}

type Child = readonly [name: string, value: DebugValue];

/** What a value opens to, and how many there were; null when there is nothing in it */
function insideOf(value: DebugValue): { readonly children: readonly Child[]; readonly size: number } | null {
  if (!isTagged(value)) return null;
  let children: readonly Child[] = [];
  let size = "size" in value ? value.size : 0;
  if (value.$t === "array" || value.$t === "set") children = value.items.map((item, i) => [String(i), item]);
  else if (value.$t === "object") children = value.entries;
  else if (value.$t === "map") children = value.entries.map(([key, item]) => [typeof key === "string" ? key : previewOf(key), item]);
  else {
    if (value.$t === "error") {
      children = [
        ...(value.stack ? [["stack", value.stack] as const] : []),
        ...(value.cause === undefined ? [] : [["cause", value.cause] as const]),
      ];
    } else if (value.$t === "bytes" && value.preview.length > 0) {
      children = [["hex", value.preview.map((byte) => byte.toString(16).padStart(2, "0")).join(" ")]];
    }
    size = children.length;
  }
  return size > 0 ? { children, size } : null;
}

/** The objects that a `ref` somewhere in the value points back to. The others' numbers would tell nothing. */
function referencedIn(value: DebugValue, ids = new Set<number>()): ReadonlySet<number> {
  if (isTagged(value) && value.$t === "ref") ids.add(value.id);
  for (const child of childrenOf(value)) referencedIn(child, ids);
  return ids;
}

interface DebugValueTreeProps {
  readonly value: DebugValue;
  readonly name?: string;
  readonly defaultOpen?: boolean;
  /** The names above this one: a value under a secret one is never copied */
  readonly path?: readonly string[];
  /** Of the whole value, from the root on down */
  readonly referencedIds?: ReadonlySet<number>;
}

const NO_PATH: readonly string[] = [];

export function DebugValueTree({ value, name, defaultOpen = false, path = NO_PATH, referencedIds }: DebugValueTreeProps): ReactElement {
  // A tree outside the panel has no copies
  const model = useContext(ModelContext);
  const [open, setOpen] = useState(defaultOpen);
  // The root looks once, and only when it opens: closed, no number is shown
  const ids = useMemo(() => referencedIds ?? (open ? referencedIn(value) : null), [referencedIds, open, value]);
  const inside = insideOf(value);
  const here = name === undefined ? path : [...path, name];
  const title = name === undefined ? null : <span className="dbg-name dbg-cut">{name}</span>;
  return (
    <div className="dbg-node">
      <div className="dbg-node-line">
        {inside ? (
          <button type="button" className="dbg-node-head dbg-node-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
            <span className="dbg-caret" />
            {title}
            <ValueLabel value={value} preview={!open} />
            {open && isTagged(value) && "id" in value && ids?.has(value.id) ? <span className="dbg-faint">#{value.id}</span> : null}
          </button>
        ) : (
          <span className="dbg-node-head">
            {title}
            {typeof value === "string" && value.includes("\n") ? <pre className="dbg-pre dbg-box dbg-full">{value}</pre> : <ValueLabel value={value} />}
          </span>
        )}
        {model ? (
          <button
            type="button"
            className="dbg-node-copy dbg-tag"
            aria-label={`Copy ${here.at(-1) ?? "value"} as JSON`}
            onClick={() => void copy(model, nodeText(value, here), here.at(-1) ?? "the value")}
          >
            Copy
          </button>
        ) : null}
      </div>
      {open && inside ? (
        <div className="dbg-children">
          {inside.children.map(([key, child], i) => (
            <DebugValueTree key={i} name={key} value={child} path={here} referencedIds={ids!} />
          ))}
          {inside.size > inside.children.length ? <span className="dbg-faint">… {inside.size - inside.children.length} more, not kept</span> : null}
        </div>
      ) : null}
    </div>
  );
}

const SIGNS = { added: ["+", "ok"], removed: ["-", "err"], changed: ["~", "led"] } as const;
const TONES = { low: "ok", medium: "warn", high: "err" } as const;

/** What a value was and what it is */
const FromTo = ({ from, to, gone }: { readonly from?: DebugValue; readonly to?: DebugValue; readonly gone?: ReactNode }): ReactElement => (
  <>
    {from === undefined ? null : <ValueLabel value={from} preview />}
    {gone || (from !== undefined && to !== undefined) ? <span aria-label="to">→</span> : null}
    {to === undefined ? gone : <ValueLabel value={to} preview />}
  </>
);

/** The entries of a value that differ, one level deep */
const Diff = ({ diff: { summary, entries, truncated } }: { readonly diff: DiffResult }): ReactElement => (
  <div className="dbg-diff dbg-box">
    <p>
      Diff <span className="dbg-diff-summary dbg-faint">{summary}</span>
    </p>
    <ul>
      {entries.map(({ key, kind, from, to }, i) => (
        <li key={i} className="dbg-diff-entry dbg-node-line" data-type={kind} data-tone={SIGNS[kind][1]}>
          <span className="dbg-diff-sym" aria-label={kind}>
            {SIGNS[kind][0]}
          </span>
          <span className="dbg-diff-key">{key}</span>
          <FromTo from={from} to={to} />
        </li>
      ))}
    </ul>
    {truncated > 0 ? <p className="dbg-faint">… {truncated} more, not compared or not kept</p> : null}
  </div>
);

/** One changed value: what it was, what it is, how much that matters, and what in it differs */
function Change({ change }: { readonly change: ChangeRecord }): ReactElement {
  const { key, verdict, from, to } = change;
  const [open, setOpen] = useState(false);
  const { delta, impact } = useMemo(() => analyzeChangeDelta(change), [change]);
  const diff = useMemo(() => diffDebugValues(from, to), [from, to]);
  // An entry without a key is the whole value again, which the line shows already
  const canOpen = diff.entries.some((entry) => entry.key !== "");
  const Line = canOpen ? "button" : "div";
  return (
    <li className="dbg-change">
      <Line className="dbg-change-line dbg-node-line" {...(canOpen && { type: "button", "aria-expanded": open, onClick: () => setOpen(!open) })}>
        {canOpen ? <span className="dbg-caret" /> : null}
        <span className="dbg-name dbg-cut">{key || "value"}</span>
        <span className="dbg-badge dbg-tag">{verdict}</span>
        <span className="dbg-diff-impact" data-impact={impact} data-tone={TONES[impact]} title={`Impact: ${impact}`}>
          {delta}
          <span className="dbg-hidden">, {impact} impact</span>
        </span>
        <FromTo from={from} to={to} gone={<span className="dbg-faint">gone</span>} />
      </Line>
      {open && canOpen ? <Diff diff={diff} /> : null}
    </li>
  );
}

export const ChangePills = ({ changes }: { readonly changes: readonly ChangeRecord[] }): ReactElement => (
  <ul className="dbg-changes">
    {changes.map((change, i) => (
      <Change key={i} change={change} />
    ))}
  </ul>
);

/** For the sheet of every part that shows a value */
export const VALUES_CSS =
  ".dbg-node-line{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 6px;min-width:0;text-align:left}" +
  ".dbg-node>.dbg-node-line{flex-wrap:nowrap}" +
  ".dbg-node-head{display:flex;align-items:baseline;gap:6px;min-width:0;min-height:18px;padding-left:10px;text-align:left}" +
  ".dbg-node-toggle{padding:0}" +
  "button:is(.dbg-node-toggle,.dbg-change-line){cursor:pointer}" +
  "button:is(.dbg-node-toggle,.dbg-change-line):hover{background:var(--ui-hover)}" +
  ".dbg-node-copy{opacity:0}" +
  ":is(.dbg-node-line:hover>.dbg-node-copy,.dbg-node-copy:focus-visible){opacity:1}" +
  "@media(hover:none){.dbg-node-copy{opacity:.75}}" +
  ".dbg-children{padding-left:8px;border-left:1px solid var(--ui-line);animation:dbg-in .18s}" +
  ".dbg-name{flex:none;max-width:32ch}" +
  ".dbg-value{display:flex;align-items:baseline;gap:5px;min-width:0;color:var(--ui-dim)}" +
  "[data-type=string]>.dbg-value-text{color:var(--ui-ok)}" +
  ":is([data-type=number],[data-type=bigint])>.dbg-value-text{color:var(--ui-accent)}" +
  ":is([data-type=boolean],[data-type=null])>.dbg-value-text{color:var(--ui-caution)}" +
  "[data-type=error]>.dbg-value-text{color:var(--ui-err)}" +
  ".dbg-pre{max-height:220px;overflow:auto}" +
  ".dbg-diff{margin:3px 0 3px 12px}" +
  ".dbg-diff>ul{max-height:160px;overflow:hidden auto;scrollbar-width:thin}" +
  ".dbg-diff-sym,.dbg-diff-impact{color:var(--tone)}";
