/** The Renders and Errors views: one line per component or problem, which opens to what's known of it. */
import { type ReactElement, type ReactNode, useMemo, useState } from "react";
import type { DebugEvent } from "../core/types";
import { explainRender } from "../react/explain";
import { Key } from "./controls";
import { errorPacket, renderPacket } from "./copy";
import { clockOf, msOf } from "./format";
import { errorGroups, renderGroups } from "./groups";
import { useModel } from "./hooks";
import { Block, Stack } from "./stream-view";
import { ChangePills, DebugValueTree } from "./value-tree";

/** More lines than this say no more */
const MAX_GROUPS = 200;

interface GroupListProps<T> {
  readonly groups: readonly T[];
  readonly label: string;
  readonly empty: string;
  keyOf(group: T): string;
  packet(group: T): string;
  head(group: T): ReactNode;
  details(group: T): ReactNode;
}

function GroupList<T>({ groups, label, empty, keyOf, packet, head, details }: GroupListProps<T>): ReactElement {
  const model = useModel();
  const [opened, setOpened] = useState<string | null>(null);
  if (groups.length === 0) return <p className="dbg-empty">{empty}</p>;
  return (
    <ul className="dbg-groups" aria-label={label}>
      {groups.slice(0, MAX_GROUPS).map((group) => {
        const key = keyOf(group);
        const open = key === opened;
        return (
          <li key={key} className="dbg-group">
            <div className="dbg-group-line">
              <button type="button" className="dbg-group-head" aria-expanded={open} onClick={() => setOpened(open ? null : key)}>
                <span className="dbg-caret" aria-hidden="true" />
                {head(group)}
              </button>
              <Key title="Copy what's known of it, as text for an agent" onClick={() => void model.copy(packet(group), "for the agent")}>
                Copy for Agent
              </Key>
            </div>
            {open ? <div className="dbg-details">{details(group)}</div> : null}
          </li>
        );
      })}
      {groups.length > MAX_GROUPS ? <li className="dbg-faint">… {groups.length - MAX_GROUPS} more</li> : null}
    </ul>
  );
}

const Count = ({ value, unit, tone }: { readonly value: number; readonly unit: string; readonly tone?: string }): ReactElement => (
  <span className="dbg-count" data-tone={value > 0 ? tone : undefined}>
    <b>{value}</b> {unit}
  </span>
);

export function RendersView({ events }: { readonly events: readonly DebugEvent[] }): ReactElement {
  const groups = useMemo(() => renderGroups(events), [events]);
  return (
    <GroupList
      groups={groups}
      label="Renders by component"
      empty="No renders logged. Turn perf:renders on for useWhyRendered, or perf:profiler for <DebugsyProfiler>."
      keyOf={(group) => group.component}
      packet={renderPacket}
      head={(group) => (
        <>
          <span className="dbg-group-name">{group.component}</span>
          <Count value={group.commits} unit={group.commits === 1 ? "commit" : "commits"} />
          <Count value={group.avoidable} unit="avoidable" tone="warn" />
          <Count value={group.slow} unit="slow" tone="error" />
        </>
      )}
      details={(group) => (
        <>
          <p className="dbg-full">{explainRender(group.last)}</p>
          {group.last.seq === group.lastSeq ? null : <p className="dbg-faint">{group.lastMessage}</p>}
          {group.worst ? (
            <p className="dbg-faint">
              Slowest commit {msOf(group.worst.actualMs)}, {msOf(group.worst.baseMs)} without memoisation
            </p>
          ) : null}
          {group.changes.length > 0 ? (
            <Block title="Last changes">
              <ChangePills changes={group.changes} />
            </Block>
          ) : null}
        </>
      )}
    />
  );
}

export function ErrorsView({ events }: { readonly events: readonly DebugEvent[] }): ReactElement {
  const groups = useMemo(() => errorGroups(events), [events]);
  return (
    <GroupList
      groups={groups}
      label="Errors and warnings"
      empty="No errors or warnings."
      keyOf={(group) => group.key}
      packet={errorPacket}
      head={(group) => (
        <>
          <span className="dbg-level" data-level={group.level}>
            {group.level}
          </span>
          <span className="dbg-group-name">{group.message}</span>
          <span className="dbg-chip">{group.source}</span>
          <Count value={group.count} unit="×" />
        </>
      )}
      details={(group) => (
        <>
          <p className="dbg-full">{group.message}</p>
          <p className="dbg-faint">
            Last at {clockOf(group.lastTs)}, seq {group.lastSeq}, {group.point}
          </p>
          <Stack title="Component stack" text={group.componentStack} />
          <Stack title="Owner stack" text={group.ownerStack} />
          {group.breadcrumbs.length > 0 ? (
            <Block title="Before it">
              <ol className="dbg-crumbs">
                {group.breadcrumbs.map((crumb, i) => (
                  <li key={i}>
                    <span className="dbg-faint">{clockOf(crumb.ts)}</span> {crumb.type} {crumb.target}
                  </li>
                ))}
              </ol>
            </Block>
          ) : null}
          {group.data === undefined ? null : (
            <Block title="Data">
              <DebugValueTree value={group.data} defaultOpen />
            </Block>
          )}
        </>
      )}
    />
  );
}
