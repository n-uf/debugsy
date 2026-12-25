/** The modules and their points, and switching them */
import { dsy } from "../kernel/api";
import type { PointDef, PointId, RuntimeSnapshot } from "../kernel/types";
import { isUpright } from "../ui-dom/bare-host";
import type { PanelModel, PanelView } from "./model";
import type { DebugsyModuleNavStyle } from "./types";

/** On `right` and `left`, where the tray is a vertical rail and the log has a width */
export { isUpright as isVertical };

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
    if (!id || !name) continue;
    const group = groups.get(id) ?? { id, label: id, description: undefined, points: [] };
    groups.set(id, group);
    group.points.push({ id: point as PointId, label: name });
  }
  return [...groups.values()].filter(({ points }) => points.length > 0);
}

/** How a module's points open where the tray is now */
export const paneStyle = ({ moduleNav, edge }: Pick<PanelView, "moduleNav" | "edge">): DebugsyModuleNavStyle =>
  isUpright(edge) ? "popover" : moduleNav;

export const isOn = (point: string): boolean => dsy.isEnabled(point as PointId);

export const onIn = (points: PointGroup["points"]): number => points.filter(({ id }) => isOn(id)).length;

const before = new WeakMap<PanelModel, { readonly pattern: string; readonly activation: RuntimeSnapshot["activation"] }>();

export function switchPoints(model: PanelModel, pattern: string, on: boolean): void {
  before.delete(model);
  dsy[on ? "enable" : "disable"](pattern);
  model.refresh();
}

/** Only this pattern on; the same one again puts back what was on before */
export function solo(model: PanelModel, pattern: string): void {
  const last = before.get(model);
  const activation = last?.activation ?? dsy.getSnapshot().activation;
  const again = last?.pattern === pattern;
  dsy.disable("*");
  if (again) {
    if (activation.mode === "all") dsy.enable("*");
    activation.patterns.forEach(dsy.enable);
    activation.excluded.forEach(dsy.disable);
    before.delete(model);
  } else {
    dsy.enable(pattern);
    before.set(model, { pattern, activation });
  }
  model.note(again ? "Back to the points from before" : `Only ${pattern} is on`);
  model.refresh();
}
