/** The Renders and Errors views: one line per component or problem, which opens to what's known of it. */
import type { ReactElement, ReactNode } from "react";
import { explainRender } from "../react/explain";
import { Key } from "./controls";
import { errorPacket, renderPacket } from "./copy";
import { clockOf, msOf } from "./format";
import type { ErrorGroup, RenderGroup } from "./groups";
import { useModel } from "./hooks";
import { Block, Stack } from "./stream-view";
import { ChangePills, DebugValueTree } from "./value-tree";

/** More lines than this say no more */
export const MAX_GROUPS = 200;

/** A message this short, on one line, is read in the row itself */
const SHORT_MESSAGE = 80;

interface GroupsProps<T> {
  readonly groups: readonly T[];
  /** The open lines, by their key */
  readonly expanded: ReadonlySet<string>;
  onExpand(key: string, open: boolean): void;
}

interface GroupListProps<T> extends GroupsProps<T> {
  readonly label: string;
  readonly empty: string;
  keyOf(group: T): string;
  packet(group: T): string;
  head(group: T): ReactNode;
  details(group: T): ReactNode;
}

function GroupList<T>({ groups, expanded, onExpand, label, empty, keyOf, packet, head, details }: GroupListProps<T>): ReactElement {
  const model = useModel();
  if (groups.length === 0) return <p className="dbg-empty">{empty}</p>;
  return (
    <ul className="dbg-groups" aria-label={label}>
      {groups.slice(0, MAX_GROUPS).map((group) => {
        const key = keyOf(group);
        const open = expanded.has(key);
        return (
          <li key={key} className="dbg-group">
            <div className="dbg-group-line">
              <button type="button" className="dbg-group-head" aria-expanded={open} onClick={() => onExpand(key, !open)}>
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

const counted = (count: number, one: string): string => (count === 1 ? one : `${one}s`);

interface CountProps {
  readonly value: number | string;
  readonly unit?: string;
  readonly tone?: "warn" | "error";
}

const Count = ({ value, unit, tone }: CountProps): ReactElement => (
  <span className="dbg-count" data-tone={tone}>
    <b>{value}</b>
    {unit ? ` ${unit}` : null}
  </span>
);

/** What is wrong with a component's renders, and nothing where nothing is */
const troublesOf = ({ avoidable, slow, alerts }: RenderGroup): readonly (CountProps & { readonly unit: string })[] =>
  [
    { value: avoidable, unit: "avoidable", tone: "warn" as const },
    { value: slow, unit: "slow", tone: "error" as const },
    { value: alerts, unit: counted(alerts, "alert"), tone: "warn" as const },
  ].filter(({ value }) => value > 0);

function RenderHead({ group }: { readonly group: RenderGroup }): ReactElement {
  const { component, commits, worst } = group;
  return (
    <>
      <span className="dbg-group-name" title={component}>
        {component}
      </span>
      <Count value={commits} unit={counted(commits, "commit")} />
      {troublesOf(group).map((trouble) => (
        <Count key={trouble.unit} {...trouble} />
      ))}
      {worst ? <Count value={msOf(worst.actualMs)} unit={commits > 1 ? "worst" : undefined} /> : null}
    </>
  );
}

function RenderDetails({ group }: { readonly group: RenderGroup }): ReactElement {
  const { commits, alerts, worst, last, lastSeq, lastMessage, changes } = group;
  const facts = [`${commits} ${counted(commits, "commit")}`, ...troublesOf(group).map(({ value, unit }) => `${value} ${unit}`)];
  // The sentence has the time of a commit; of a single one only the time without memoisation is news
  const tellsWorst = worst && (commits > 1 || msOf(worst.baseMs) !== msOf(worst.actualMs));
  return (
    <>
      <p className="dbg-full">{explainRender(last)}</p>
      {commits > 1 || alerts > 0 ? <p className="dbg-faint">{facts.join(" · ")}</p> : null}
      {last.seq === lastSeq ? null : <p className="dbg-faint">{lastMessage}</p>}
      {tellsWorst ? (
        <p className="dbg-faint">
          Slowest commit {msOf(worst.actualMs)}, {msOf(worst.baseMs)} without memoisation
        </p>
      ) : null}
      {changes.length > 0 ? (
        <Block title="Last changes">
          <ChangePills changes={changes} />
        </Block>
      ) : null}
    </>
  );
}

export const RendersView = (props: GroupsProps<RenderGroup>): ReactElement => (
  <GroupList
    {...props}
    label="Renders by component"
    empty="No renders logged. Turn perf:renders on for useWhyRendered, or perf:profiler for <DebugsyProfiler>."
    keyOf={(group) => group.component}
    packet={renderPacket}
    head={(group) => <RenderHead group={group} />}
    details={(group) => <RenderDetails group={group} />}
  />
);

const isShort = (message: string): boolean => !message.includes("\n") && message.length <= SHORT_MESSAGE;

const ErrorHead = ({ group: { lastTs, level, source, message, count } }: { readonly group: ErrorGroup }): ReactElement => (
  <>
    <span className="dbg-log-time">{clockOf(lastTs).slice(0, 8)}</span>
    <span className="dbg-level" data-level={level}>
      {level}
    </span>
    <span className="dbg-chip">{source}</span>
    {/* A short one is nowhere else: where the panel is too narrow for it, the open row shows it on more lines */}
    <span className="dbg-group-name" title={message} data-short={isShort(message) || undefined}>
      {message}
    </span>
    {count > 1 ? <span className="dbg-log-freq">×{count}</span> : null}
  </>
);

function ErrorDetails({ group }: { readonly group: ErrorGroup }): ReactElement {
  const { message, point, lastTs, lastSeq, count, componentStack, ownerStack, breadcrumbs, data } = group;
  return (
    <>
      {isShort(message) ? null : <p className="dbg-full">{message}</p>}
      <p className="dbg-faint">
        {[point, clockOf(lastTs), `seq ${lastSeq}`, `${count} ${counted(count, "occurrence")}`].join(" · ")}
      </p>
      <Stack title="Component stack" text={componentStack} />
      <Stack title="Owner stack" text={ownerStack} />
      {breadcrumbs.length > 0 ? (
        <Block title="Before it">
          <ol className="dbg-crumbs">
            {breadcrumbs.map((crumb, i) => (
              <li key={i}>
                <span className="dbg-faint">{clockOf(crumb.ts)}</span> {crumb.type} {crumb.target}
              </li>
            ))}
          </ol>
        </Block>
      ) : null}
      {data === undefined ? null : (
        <Block title="Data">
          <DebugValueTree value={data} defaultOpen />
        </Block>
      )}
    </>
  );
}

export const ErrorsView = (props: GroupsProps<ErrorGroup>): ReactElement => (
  <GroupList
    {...props}
    label="Errors and warnings"
    empty="No errors or warnings."
    keyOf={(group) => group.key}
    packet={errorPacket}
    head={(group) => <ErrorHead group={group} />}
    details={(group) => <ErrorDetails group={group} />}
  />
);
