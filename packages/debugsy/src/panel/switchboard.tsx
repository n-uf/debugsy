import type { ReactElement } from "react";
import { api } from "../core/global";
import type { ModuleDef, PointId, RuntimeSnapshot } from "../core/types";
import { useModel } from "./hooks";

interface SwitchProps {
  readonly name: string;
  readonly hint: string;
  readonly state: "on" | "part" | "off";
  readonly pattern: string;
  readonly className: string;
}

function Switch({ name, hint, state, pattern, className }: SwitchProps): ReactElement {
  const model = useModel();
  return (
    <button
      type="button"
      className={`dbg-switch ${className}`}
      aria-pressed={state === "part" ? "mixed" : state === "on"}
      title={`${pattern}${hint ? `: ${hint}` : ""}\nAlt+click for only this one`}
      onClick={(event) => (event.altKey ? model.solo(pattern) : model.toggleModule(pattern, state !== "on"))}
    >
      <span className="dbg-led" data-state={state} aria-hidden="true" />
      <span className="dbg-switch-name">{name}</span>
    </button>
  );
}

function Module({ id, def }: { readonly id: string; readonly def: ModuleDef }): ReactElement {
  const points = Object.entries(def.points).map(([name, point]) => {
    const pattern: PointId = `${id}:${name}`;
    return { name, point, pattern, on: api.isEnabled(pattern) };
  });
  const on = points.filter((point) => point.on).length;
  return (
    <div className="dbg-module" role="group" aria-label={def.label}>
      <Switch
        className="dbg-switch-module"
        name={def.label}
        hint={def.description ?? ""}
        pattern={`${id}:*`}
        state={on === 0 ? "off" : on === points.length ? "on" : "part"}
      />
      {points.map(({ name, point, pattern, on: isOn }) => (
        <Switch key={name} className="" name={point.label} hint={point.description ?? ""} pattern={pattern} state={isOn ? "on" : "off"} />
      ))}
    </div>
  );
}

/** Every module with a light per point: a click turns it on or off, Alt+click leaves only that one on */
export function Switchboard({ modules }: { readonly modules: RuntimeSnapshot["modules"] }): ReactElement {
  return (
    <nav className="dbg-switchboard" aria-label="Debug points">
      {Object.entries(modules).map(([id, def]) => (
        <Module key={id} id={id} def={def} />
      ))}
    </nav>
  );
}
