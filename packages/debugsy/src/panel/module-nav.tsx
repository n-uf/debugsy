import { type ReactElement, type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "../core/global";
import type { PointDef, PointId, RuntimeSnapshot } from "../core/types";
import { type LampState, Word, WordDivider } from "./controls";
import { useModel } from "./hooks";

const HOLD_MS = 400;

type Led = Extract<LampState, "on" | "partial" | "off">;

const LED_TEXT: Readonly<Record<Led, string>> = { on: "all points on", partial: "some points on", off: "all points off" };
const pressedOf = (led: Led): boolean | "mixed" => (led === "partial" ? "mixed" : led === "on");

export interface PointGroup {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly points: readonly (PointDef & { readonly id: PointId })[];
}

/** By what stands before the `:`. A point that was only logged to, or only switched on, has its name for a label. */
export function pointGroups({ modules, events, activation }: RuntimeSnapshot): PointGroup[] {
  const groups = new Map(
    Object.entries(modules).map(([id, { label, description, points }]) => [
      id,
      { id, label, description, points: Object.entries(points).map(([name, point]) => ({ ...point, id: `${id}:${name}` as PointId })) },
    ]),
  );
  const known = new Set<string>([...groups.values()].flatMap(({ points }) => points.map(({ id }) => id)));
  for (const point of [...events.map((event) => event.point), ...activation.patterns, ...activation.excluded]) {
    if (known.has(point)) continue;
    known.add(point);
    const [, id, name] = /^([^:*]+):([^*]+)$/.exec(point) ?? [];
    if (id === undefined || name === undefined) continue;
    const group = groups.get(id) ?? { id, label: id, description: undefined, points: [] };
    groups.set(id, group);
    group.points.push({ id: point as PointId, label: name });
  }
  return [...groups.values()].filter(({ points }) => points.length > 0);
}

export const pointsOn = (groups: readonly PointGroup[]): number =>
  groups.flatMap(({ points }) => points).filter(({ id }) => api.isEnabled(id)).length;

/** Lit when all its points are on, half lit when some are */
function ledOf(points: PointGroup["points"]): Led {
  const on = points.filter(({ id }) => api.isEnabled(id)).length;
  return on === 0 ? "off" : on === points.length ? "on" : "partial";
}

/** As wide as what's in it, and it gets there smoothly: the readout beside it moves along */
function Frame({ children }: { readonly children: ReactNode }): ReactElement {
  const inside = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number>();
  useLayoutEffect(() => {
    const element = inside.current;
    if (!element || typeof ResizeObserver !== "function") return;
    const observer = new ResizeObserver(() => setWidth(Math.ceil(element.getBoundingClientRect().width)));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <div className="dbg-nav-frame" style={{ width }}>
      <div ref={inside}>{children}</div>
    </div>
  );
}

/**
 * The points, on two levels.
 *
 * 1. A word per module with a lamp: click to open it, hold to switch all its points, Alt+click for only this one.
 * 2. A word per point, and a way back.
 */
export function ModuleNav({ groups }: { readonly groups: readonly PointGroup[] }): ReactElement | null {
  const model = useModel();
  const [selected, setSelected] = useState<string | null>(null);
  const hold = useRef<{ timer?: ReturnType<typeof setTimeout>; down: boolean; fired: boolean }>({ down: false, fired: false });
  useEffect(() => {
    const { current } = hold;
    return () => clearTimeout(current.timer);
  }, []);

  /** Off when any of them is on, as the lamp says */
  const toggleAll = (pattern: string, name: string, led: Led): void => {
    model.toggleModule(pattern, led === "off");
    model.note(`All ${name} points ${led === "off" ? "enabled" : "disabled"}`);
  };
  const open = groups.find(({ id }) => id === selected);

  if (open) {
    const led = ledOf(open.points);
    return (
      <Frame>
        <div key={open.id} className="dbg-nav" role="group" aria-label={`${open.label} points`}>
          <div className="dbg-grid">
            <Word block tone="led" onClick={() => setSelected(null)} title="Back to modules" hint="Back to the modules">
              ← {open.label}
            </Word>
            <Word
              block
              lamp={led}
              pressed={pressedOf(led)}
              label={`All ${open.label} points, ${LED_TEXT[led]}`}
              hint={`Turn all ${open.label} points ${led === "off" ? "on" : "off"}`}
              onClick={() => toggleAll(`${open.id}:*`, open.label, led)}
            >
              All
            </Word>
          </div>
          <WordDivider />
          <div className="dbg-grid">
            {open.points.map(({ id, label, description }) => {
              const on = api.isEnabled(id);
              return (
                <Word
                  key={id}
                  block
                  lamp={on ? "on" : "off"}
                  active={on}
                  pressed={on}
                  title={`${id}: Alt+click for only this one`}
                  hint={`${id}${description ? `: ${description}` : ""}`}
                  onClick={(event) => {
                    if (event.altKey) return model.solo(id);
                    model.toggleModule(id, !on);
                    model.note(`${on ? "Disabled" : "Enabled"} ${label}`);
                  }}
                >
                  {label}
                </Word>
              );
            })}
          </div>
        </div>
      </Frame>
    );
  }

  const [first, ...rest] = groups;
  if (!first) return null;
  const everyLed = ledOf(groups.flatMap(({ points }) => points));
  const moduleWord = ({ id, label, description, points }: PointGroup): ReactElement => {
    const led = ledOf(points);
    return (
      <Word
        key={id}
        block
        lamp={led}
        active={led !== "off"}
        label={`${label}, ${LED_TEXT[led]}`}
        title={`${label}: click to open, hold to toggle all, Alt+click for only this one`}
        hint={`${label}${description ? `: ${description}` : ""} (hold to toggle all)`}
        onPointerDown={(event) => {
          clearTimeout(hold.current.timer);
          hold.current.fired = false;
          hold.current.down = event.button === 0;
          if (!hold.current.down) return;
          hold.current.timer = setTimeout(() => {
            hold.current.fired = true;
            toggleAll(`${id}:*`, label, led);
          }, HOLD_MS);
        }}
        onPointerEnd={({ type }) => {
          clearTimeout(hold.current.timer);
          // Left or cancelled while down, the press ends in no click. A finger leaves after it is up, before its click.
          if (hold.current.down && type !== "pointerup") hold.current.fired = false;
          hold.current.down = false;
        }}
        onClick={(event) => {
          // The click that ends a hold. The keyboard's has no detail, and is always meant.
          const held = hold.current.fired && event.detail !== 0;
          hold.current.fired = false;
          if (held) return;
          if (event.altKey) model.solo(`${id}:*`);
          else setSelected(id);
        }}
      >
        {label}
      </Word>
    );
  };
  return (
    <Frame>
      <div className="dbg-nav" role="group" aria-label="Modules">
        <div className="dbg-grid">
          {moduleWord(first)}
          <Word
            block
            lamp={everyLed}
            pressed={pressedOf(everyLed)}
            label={`All points, ${LED_TEXT[everyLed]}`}
            hint={`Turn every point ${everyLed === "on" ? "off" : "on"}`}
            onClick={() => {
              model.toggleModule("*", everyLed !== "on");
              model.note(`All points ${everyLed === "on" ? "disabled" : "enabled"}`);
            }}
          >
            All
          </Word>
        </div>
        <WordDivider />
        <div className="dbg-grid">{rest.map(moduleWord)}</div>
      </div>
    </Frame>
  );
}
