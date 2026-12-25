/**
 * Shows a `DebugValue` as it is stored. Closed, a value costs one short line; its children are made when it opens.
 */
import { type ReactElement, useContext, useMemo, useState } from "react";
import type { ChangeRecord, DebugValue } from "../core/types";
import { analyzeChangeDelta, diffDebugValues, type DiffResult } from "../react/diff";
import { nodeText } from "./copy";
import { isTagged, labelOf, previewOf } from "./format";
import { ModelContext } from "./hooks";

/** The tags whose text alone doesn't say what they are */
const BADGES: Readonly<Record<string, string>> = {
  undefined: "undef",
  number: "num",
  string: "cut",
  bigint: "bigint",
  symbol: "symbol",
  date: "date",
  regexp: "regexp",
  function: "fn",
  error: "error",
  bytes: "bytes",
  element: "element",
  dom: "dom",
  fiber: "fiber",
  getter: "getter",
  ref: "ref",
  cut: "cut",
  opaque: "opaque",
  redacted: "secret",
  hidden: "hidden",
};

const typeOf = (value: DebugValue): string => (isTagged(value) ? value.$t : value === null ? "null" : typeof value);

export function ValueLabel({ value, preview = false }: { readonly value: DebugValue; readonly preview?: boolean }): ReactElement {
  const type = typeOf(value);
  const badge = isTagged(value) ? BADGES[type] : undefined;
  return (
    <span className="dbg-value" data-type={type}>
      {badge ? <span className="dbg-badge">{badge}</span> : null}
      <span className="dbg-value-text">{preview ? previewOf(value) : labelOf(value, 400)}</span>
    </span>
  );
}

interface Child {
  readonly name: string;
  readonly value: DebugValue;
}

/** What a value opens to; null when there is nothing in it */
function childrenOf(value: DebugValue): { readonly children: readonly Child[]; readonly size: number } | null {
  if (!isTagged(value)) return null;
  switch (value.$t) {
    case "array":
    case "set":
      return value.size > 0 ? { size: value.size, children: value.items.map((item, i) => ({ name: String(i), value: item })) } : null;
    case "object":
      return value.size > 0 ? { size: value.size, children: value.entries.map(([name, item]) => ({ name, value: item })) } : null;
    case "map":
      return value.size > 0
        ? {
            size: value.size,
            children: value.entries.map(([key, item]) => ({ name: typeof key === "string" ? key : previewOf(key), value: item })),
          }
        : null;
    case "error": {
      const children: Child[] = [];
      if (value.stack) children.push({ name: "stack", value: value.stack });
      if (value.cause !== undefined) children.push({ name: "cause", value: value.cause });
      return children.length > 0 ? { size: children.length, children } : null;
    }
    case "bytes":
      return value.preview.length > 0
        ? {
            size: 1,
            children: [{ name: "hex", value: value.preview.map((byte) => byte.toString(16).padStart(2, "0")).join(" ") }],
          }
        : null;
    default:
      return null;
  }
}

const NO_IDS: ReadonlySet<number> = new Set();

/** The objects that a `ref` somewhere in the value points back to. The others' numbers would tell nothing. */
function referencedIn(root: DebugValue): ReadonlySet<number> {
  const ids = new Set<number>();
  const walk = (value: DebugValue | undefined): void => {
    if (value === undefined || !isTagged(value)) return;
    if (value.$t === "ref") ids.add(value.id);
    else if (value.$t === "array" || value.$t === "set") value.items.forEach(walk);
    else if (value.$t === "object") value.entries.forEach(([, item]) => walk(item));
    else if (value.$t === "map") value.entries.forEach((entry) => entry.forEach(walk));
    else if (value.$t === "error") walk(value.cause);
  };
  walk(root);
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

/** Shown with the pointer on the node. A tree outside the panel has none. */
function CopyNode({ value, path }: { readonly value: DebugValue; readonly path: readonly string[] }): ReactElement | null {
  const model = useContext(ModelContext);
  if (!model) return null;
  const name = path[path.length - 1];
  return (
    <button
      type="button"
      className="dbg-node-copy"
      aria-label={`Copy ${name ?? "value"} as JSON`}
      onClick={() => void model.copy(nodeText(value, path), name === undefined ? "the value" : name)}
    >
      Copy
    </button>
  );
}

export function DebugValueTree({ value, name, defaultOpen = false, path = NO_PATH, referencedIds }: DebugValueTreeProps): ReactElement {
  const [open, setOpen] = useState(defaultOpen);
  // The root looks once, and only when it opens: closed, no number is shown
  const ids = useMemo(() => referencedIds ?? (open ? referencedIn(value) : NO_IDS), [referencedIds, open, value]);
  const inside = childrenOf(value);
  const here = name === undefined ? path : [...path, name];
  const title = name === undefined ? null : <span className="dbg-name">{name}</span>;
  if (!inside) {
    const long = typeof value === "string" && value.includes("\n");
    return (
      <div className="dbg-node">
        <div className="dbg-node-line">
          <span className="dbg-node-head">
            {title}
            {long ? <pre className="dbg-pre">{value}</pre> : <ValueLabel value={value} />}
          </span>
          <CopyNode value={value} path={here} />
        </div>
      </div>
    );
  }
  const missing = inside.size - inside.children.length;
  const id = isTagged(value) && "id" in value ? value.id : null;
  return (
    <div className="dbg-node">
      <div className="dbg-node-line">
        <button type="button" className="dbg-node-head dbg-node-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="dbg-caret" aria-hidden="true" />
          {title}
          <ValueLabel value={value} preview={!open} />
          {open && id !== null && ids.has(id) ? <span className="dbg-faint">#{id}</span> : null}
        </button>
        <CopyNode value={value} path={here} />
      </div>
      {open ? (
        <div className="dbg-children">
          {inside.children.map((child, i) => (
            <DebugValueTree key={i} name={child.name} value={child.value} path={here} referencedIds={ids} />
          ))}
          {missing > 0 ? <span className="dbg-faint">… {missing} more, not kept</span> : null}
        </div>
      ) : null}
    </div>
  );
}

const SIGNS = { added: "+", removed: "-", changed: "~" } as const;

/** The entries of a value that differ, one level deep */
function Diff({ diff }: { readonly diff: DiffResult }): ReactElement {
  return (
    <div className="dbg-diff">
      <div className="dbg-diff-head">
        <span className="dbg-diff-tag">Diff</span>
        <span className="dbg-diff-summary">{diff.summary}</span>
      </div>
      <ul className="dbg-diff-list">
        {diff.entries.map(({ key, kind, from, to }, i) => (
          <li key={i} className="dbg-diff-entry" data-type={kind}>
            <span className="dbg-diff-sym" aria-label={kind}>
              {SIGNS[kind]}
            </span>
            <span className="dbg-diff-key">{key}</span>
            {from === undefined ? null : <ValueLabel value={from} preview />}
            {from === undefined || to === undefined ? null : <span aria-label="to">→</span>}
            {to === undefined ? null : <ValueLabel value={to} preview />}
          </li>
        ))}
      </ul>
      {diff.truncated > 0 ? <p className="dbg-diff-more">… {diff.truncated} more, not compared or not kept</p> : null}
    </div>
  );
}

/** One changed value: what it was, what it is, how much that matters, and what in it differs */
function Change({ change }: { readonly change: ChangeRecord }): ReactElement {
  const { key, verdict, from, to } = change;
  const [open, setOpen] = useState(false);
  const { delta, impact } = useMemo(() => analyzeChangeDelta(change), [change]);
  const diff = useMemo(() => diffDebugValues(from, to), [from, to]);
  // An entry without a key is the whole value again, which the line shows already
  const canOpen = diff.entries.some((entry) => entry.key !== "");
  const line = (
    <>
      {canOpen ? <span className="dbg-caret" aria-hidden="true" /> : null}
      <span className="dbg-name">{key || "value"}</span>
      <span className="dbg-badge">{verdict}</span>
      <span className="dbg-diff-impact" data-impact={impact} title={`Impact: ${impact}`}>
        {delta}
        <span className="dbg-hidden">, {impact} impact</span>
      </span>
      {from === undefined ? null : <ValueLabel value={from} preview />}
      <span aria-label="to">→</span>
      {to === undefined ? <span className="dbg-faint">gone</span> : <ValueLabel value={to} preview />}
    </>
  );
  return (
    <li className="dbg-change" data-verdict={verdict}>
      {canOpen ? (
        <button type="button" className="dbg-change-line" aria-expanded={open} onClick={() => setOpen(!open)}>
          {line}
        </button>
      ) : (
        <div className="dbg-change-line">{line}</div>
      )}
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
