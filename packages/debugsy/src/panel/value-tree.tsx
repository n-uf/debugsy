/**
 * Shows a `DebugValue` as it is stored. Closed, a value costs one short line; its children are made when it opens.
 */
import { type ReactElement, useState } from "react";
import type { ChangeRecord, DebugValue } from "../core/types";
import { isTagged, labelOf, previewOf } from "./format";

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

interface DebugValueTreeProps {
  readonly value: DebugValue;
  readonly name?: string;
  readonly defaultOpen?: boolean;
}

export function DebugValueTree({ value, name, defaultOpen = false }: DebugValueTreeProps): ReactElement {
  const [open, setOpen] = useState(defaultOpen);
  const inside = childrenOf(value);
  const title = name === undefined ? null : <span className="dbg-name">{name}</span>;
  if (!inside) {
    const long = typeof value === "string" && value.includes("\n");
    return (
      <div className="dbg-node">
        <span className="dbg-node-head">
          {title}
          {long ? <pre className="dbg-pre">{value}</pre> : <ValueLabel value={value} />}
        </span>
      </div>
    );
  }
  const missing = inside.size - inside.children.length;
  const id = isTagged(value) && "id" in value ? value.id : null;
  return (
    <div className="dbg-node">
      <button type="button" className="dbg-node-head dbg-node-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="dbg-caret" aria-hidden="true" />
        {title}
        <ValueLabel value={value} preview={!open} />
        {open && id !== null ? <span className="dbg-faint">#{id}</span> : null}
      </button>
      {open ? (
        <div className="dbg-children">
          {inside.children.map((child, i) => (
            <DebugValueTree key={i} name={child.name} value={child.value} />
          ))}
          {missing > 0 ? <span className="dbg-faint">… {missing} more, not kept</span> : null}
        </div>
      ) : null}
    </div>
  );
}

/** One changed value: what it was, what it is, and whether that is a change at all */
export function ChangePills({ changes }: { readonly changes: readonly ChangeRecord[] }): ReactElement {
  return (
    <ul className="dbg-changes">
      {changes.map(({ key, verdict, from, to }, i) => (
        <li key={i} className="dbg-change" data-verdict={verdict}>
          <span className="dbg-name">{key || "value"}</span>
          <span className="dbg-badge">{verdict}</span>
          {from === undefined ? null : <ValueLabel value={from} preview />}
          <span aria-label="to">→</span>
          {to === undefined ? <span className="dbg-faint">gone</span> : <ValueLabel value={to} preview />}
        </li>
      ))}
    </ul>
  );
}
