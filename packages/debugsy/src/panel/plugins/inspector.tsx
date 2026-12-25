/** What a row opens to: its facts, and every value it holds as a tree, down to the entries that differ. */
import type { ReactElement } from "react";
import { explainRender } from "../../inspect/explain";
import type { DebugEvent, DebugValue } from "../../kernel/types";
import { Block } from "../controls";
import { msOf } from "../format";
import { ChangePills, DebugValueTree, VALUES_CSS } from "../value-tree";

export const Stack = ({ title, text }: { readonly title: string; readonly text: string | undefined }): ReactElement | null =>
  text?.trim() ? (
    <Block title={title}>
      <pre className="dbg-pre dbg-box dbg-full">{text.trim().replace(/^[^\S\n]+/gm, "")}</pre>
    </Block>
  ) : null;

export const Changes = ({ title, changes }: { readonly title: string; readonly changes: Parameters<typeof ChangePills>[0]["changes"] }): ReactElement | null =>
  changes.length > 0 ? (
    <Block title={title}>
      <ChangePills changes={changes} />
    </Block>
  ) : null;

/** What every event has, and is shown elsewhere */
const COMMON = /^(kind|seq|ts|monoMs|point|level|message|tags|traceId|spanId|data)$/;

function Details({ event }: { readonly event: DebugEvent; readonly expanded: boolean }): ReactElement {
  const { kind } = event;
  const facts = [
    `seq ${event.seq}`,
    `+${msOf(event.monoMs)}`,
    kind,
    event.level,
    kind === "span" && `${event.status}, ${msOf(event.durationMs)}`,
    kind === "error" && event.source,
    kind === "render" && event.actualMs !== undefined && `${msOf(event.actualMs)} of ${msOf(event.baseMs ?? 0)}`,
    event.traceId && `trace ${event.traceId.slice(0, 8)}`,
    event.spanId && `span ${event.spanId.slice(0, 8)}`,
  ].filter(Boolean);
  const values: readonly (readonly [string, DebugValue | undefined])[] = [
    ["Data", event.data],
    ["Cause", kind === "log" ? event.cause : undefined],
    ["Result", kind === "span" ? event.result : undefined],
    // Of an app's own kind every other field is a value
    ...((kind as string).startsWith("ext:") ? Object.entries(event).filter(([key]) => !COMMON.test(key)) : []),
  ];
  return (
    <div className="dbg-details">
      <p className="dbg-full">{event.message}</p>
      <p className="dbg-faint">{facts.join(" · ")}</p>
      {kind === "render" && event.changes ? <p className="dbg-full">{explainRender(event)}</p> : null}
      {"changes" in event ? <Changes title="Changes" changes={event.changes ?? []} /> : null}
      {values.map(([title, value]) =>
        value === undefined ? null : (
          <Block key={title} title={title}>
            <DebugValueTree value={value} defaultOpen />
          </Block>
        ),
      )}
      {kind === "span" && event.annotations?.length ? (
        <Block title="Annotations">
          {event.annotations.map((note, i) => (
            <DebugValueTree key={i} value={note} />
          ))}
        </Block>
      ) : null}
      {kind === "error" ? (
        <>
          <Stack title="Component stack" text={event.componentStack} />
          <Stack title="Owner stack" text={event.ownerStack} />
        </>
      ) : null}
    </div>
  );
}

/** `*`: every kind and point that no other plugin draws */
export const rowRenderers = { "*": Details };

export const css = VALUES_CSS;
