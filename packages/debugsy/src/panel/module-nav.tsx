/**
 * The modules in the tray, and the three ways their points open: in place (`capsule`), on a shelf beside the module
 * (`popover`), or in a row across the panel (`strip`). The gestures are the same in all of them: a click on a module
 * switches all its points, holding it opens them, Alt+click leaves only it on, and the arrows up and down open it too.
 * A vertical rail has room for neither a capsule nor a strip, so there they all open as a popover.
 */
import { type ReactElement, type ReactNode, type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "../core/global";
import type { PointDef, PointId, RuntimeSnapshot } from "../core/types";
import { CloseIcon, Key, type LampState, Word, WordDivider } from "./controls";
import { useModel, usePresence, useView } from "./hooks";
import { isVertical, type PanelView } from "./model";
import type { DebugsyModuleNavStyle } from "./types";

/** As long as the stylesheet's `.dbg-charge` */
const HOLD_MS = 350;
/** As long as `dbg-k-unfade`: a capsule's points leaving */
const CAPSULE_MS = 140;
/** As long as `dbg-k-fold`: the strip and the popover leaving */
const PANE_MS = 180;
/** Between the popover and the window's edges */
const GAP_PX = 8;
const POPOVER_HEIGHT_PX = 320;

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

/** How a module's points open where the tray is now */
export const paneStyle = ({ moduleNav, edge }: Pick<PanelView, "moduleNav" | "edge">): DebugsyModuleNavStyle =>
  isVertical(edge) ? "popover" : moduleNav;

export const pointsOn = (groups: readonly PointGroup[]): number =>
  groups.flatMap(({ points }) => points).filter(({ id }) => api.isEnabled(id)).length;

/** Lit when all its points are on, half lit when some are */
function ledOf(points: PointGroup["points"]): Led {
  const on = points.filter(({ id }) => api.isEnabled(id)).length;
  return on === 0 ? "off" : on === points.length ? "on" : "partial";
}

/** The word of a module in the tray */
const chipOf = (root: ParentNode, module: string): HTMLElement | undefined =>
  [...root.querySelectorAll<HTMLElement>("[data-dbg-module]")].find((chip) => chip.dataset.dbgModule === module);

/** Off when any of them is on, as the lamp says */
function useToggleAll(): (group: PointGroup) => void {
  const model = useModel();
  return ({ id, label, points }) => {
    const on = ledOf(points) === "off";
    model.toggleModule(`${id}:*`, on);
    model.note(`All ${label} points ${on ? "enabled" : "disabled"}`);
  };
}

const PointCount = ({ points }: { readonly points: PointGroup["points"] }): ReactElement => (
  // As wide with any count, so that nothing beside it moves
  <span className="dbg-module-count" style={{ minWidth: `${String(points.length).length * 2 + 4}ch` }}>
    {points.filter(({ id }) => api.isEnabled(id)).length}/{points.length} ON
  </span>
);

interface PointSwitchProps {
  readonly point: PointGroup["points"][number];
  /** Says what the point is for, beside its name */
  readonly described?: boolean;
  readonly block?: boolean;
}

function PointSwitch({ point: { id, label, description }, described, block }: PointSwitchProps): ReactElement {
  const model = useModel();
  const on = api.isEnabled(id);
  return (
    <Word
      block={block}
      lamp={on ? "on" : "off"}
      active={on}
      pressed={on}
      topic="modules"
      title={`${id}: Alt+click for only this one`}
      hint={`${id}${description ? `: ${description}` : ""}`}
      onClick={(event) => {
        if (event.altKey) return model.solo(id);
        model.toggleModule(id, !on);
        model.note(`${on ? "Disabled" : "Enabled"} ${label}`);
      }}
    >
      {label}
      {described && description ? <span className="dbg-module-desc">{description}</span> : null}
    </Word>
  );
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

interface CellProps {
  readonly group: PointGroup;
  /** Open as a capsule */
  readonly isOpen: boolean;
  /** Its word, which stays the same element whether it is open or not: so does the focus on it */
  readonly children: ReactNode;
}

/** A module's place in the grid: its word, and around it, while it is open as a capsule, its points */
function ModuleCell({ group: { id, label, points }, isOpen, children }: CellProps): ReactElement {
  const model = useModel();
  const [held, leaving] = usePresence(isOpen, false, CAPSULE_MS);
  const cell = useRef<HTMLDivElement>(null);

  // What has the focus is about to go: it goes back to the module's word
  useLayoutEffect(() => {
    const element = cell.current;
    if (!leaving || !element) return;
    const focused = (element.getRootNode() as Document | ShadowRoot).activeElement;
    const chip = chipOf(element, id);
    if (focused !== chip && element.contains(focused)) chip?.focus();
  }, [leaving, id]);
  // Where the modules scroll sideways, the whole capsule comes into sight
  useEffect(() => {
    if (isOpen) cell.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [isOpen]);

  return (
    <div
      ref={cell}
      className="dbg-module"
      data-open={held || undefined}
      data-leaving={leaving || undefined}
      role={held ? "group" : undefined}
      aria-label={held ? `${label} points` : undefined}
    >
      {children}
      {held ? (
        <>
          <div className="dbg-module-side">
            <PointCount points={points} />
            <Key
              label={`Close ${label} points`}
              className="dbg-square"
              onClick={() => {
                if (cell.current) chipOf(cell.current, id)?.focus();
                model.set({ openModule: null });
              }}
            >
              <CloseIcon />
            </Key>
          </div>
          <WordDivider />
          <div className="dbg-module-points">
            {points.map((point) => (
              <PointSwitch key={point.id} point={point} block />
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}

/** The press on a module's word: a short one is a click, a long one opens the module */
function useHold(onHold: (module: string) => void): {
  readonly holding: string | null;
  press(module: string, button: number): void;
  end(type: string): void;
  /** A new press: an earlier hold has no click left to end it */
  forget(): void;
  /** Whether this click only ends a hold. The keyboard's has no detail, and is always meant. */
  swallows(detail: number): boolean;
} {
  const [holding, setHolding] = useState<string | null>(null);
  const hold = useRef<{ timer?: ReturnType<typeof setTimeout>; down: boolean; fired: boolean }>({ down: false, fired: false });
  useEffect(() => {
    const { current } = hold;
    return () => clearTimeout(current.timer);
  }, []);
  return {
    holding,
    press(module, button) {
      clearTimeout(hold.current.timer);
      hold.current.fired = false;
      hold.current.down = button === 0;
      if (!hold.current.down) return;
      setHolding(module);
      hold.current.timer = setTimeout(() => {
        hold.current.fired = true;
        onHold(module);
      }, HOLD_MS);
    },
    end(type) {
      clearTimeout(hold.current.timer);
      setHolding(null);
      // Left or cancelled while down, the press ends in no click. A finger leaves after it is up, before its click.
      if (hold.current.down && type !== "pointerup") hold.current.fired = false;
      hold.current.down = false;
    },
    forget() {
      hold.current.fired = false;
    },
    swallows(detail) {
      const held = hold.current.fired && detail !== 0;
      hold.current.fired = false;
      return held;
    },
  };
}

/** A word per module with a lamp, two rows high, and a word for every point there is */
export function ModuleNav({ groups }: { readonly groups: readonly PointGroup[] }): ReactElement | null {
  const model = useModel();
  const view = useView();
  const { openModule } = view;
  const moduleNav = paneStyle(view);
  const toggleAll = useToggleAll();
  const openOrClose = (module: string): void => {
    model.touchControl("modules");
    model.toggleOpen(module);
  };
  const hold = useHold(openOrClose);

  const [first, ...rest] = groups;
  if (!first) return null;
  const everyLed = ledOf(groups.flatMap(({ points }) => points));
  const moduleCell = (group: PointGroup): ReactElement => {
    const { id, label, description, points } = group;
    const led = ledOf(points);
    return (
      <ModuleCell key={id} group={group} isOpen={moduleNav === "capsule" && openModule === id}>
        <Word
          block
          module={id}
          lamp={led}
          active={led !== "off"}
          pressed={pressedOf(led)}
          expanded={openModule === id}
          holding={hold.holding === id}
          topic="modules"
          label={`${label}, ${LED_TEXT[led]}`}
          title={`${label}: click to toggle all, hold or ↑ ↓ to open, Alt+click for only this one`}
          hint={`${label}${description ? `: ${description}` : ""} (hold to open)`}
          onPointerDown={(event) => hold.press(id, event.button)}
          onPointerEnd={(event) => hold.end(event.type)}
          // A finger held down asks for a menu
          onContextMenu={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
            event.preventDefault();
            openOrClose(id);
          }}
          onClick={(event) => {
            if (event.altKey) model.solo(`${id}:*`);
            else toggleAll(group);
          }}
        >
          {label}
        </Word>
      </ModuleCell>
    );
  };
  return (
    <Frame>
      <div
        className="dbg-nav"
        role="group"
        aria-label="Modules"
        data-style={moduleNav}
        data-capsule={(moduleNav === "capsule" && groups.some(({ id }) => id === openModule)) || undefined}
        onPointerDownCapture={hold.forget}
        // The click that ends a hold, on whatever is under the pointer by then: a capsule opens under it
        onClickCapture={(event) => {
          if (!hold.swallows(event.detail)) return;
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        <div className="dbg-grid">
          {moduleCell(first)}
          <Word
            block
            lamp={everyLed}
            pressed={pressedOf(everyLed)}
            topic="modules"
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
        <div className="dbg-grid">{rest.map(moduleCell)}</div>
      </div>
    </Frame>
  );
}

/** The open module, for the popover and the strip, and past its closing while it animates out */
function usePane(
  style: DebugsyModuleNavStyle,
  groups: readonly PointGroup[],
): { readonly group: PointGroup; readonly leaving: boolean } | null {
  const view = useView();
  const id = paneStyle(view) === style ? view.openModule : null;
  const [held, leaving] = usePresence(id !== null, false, PANE_MS);
  const [last, setLast] = useState(id);
  if (id !== null && id !== last) setLast(id);
  const group = held ? groups.find((each) => each.id === (id ?? last)) : undefined;
  return group ? { group, leaving } : null;
}

/** A pane that closes with the focus in it gives it back to the module's word */
function useReturnFocus(pane: RefObject<HTMLElement | null>, module: string, leaving: boolean): void {
  useLayoutEffect(() => {
    const element = pane.current;
    if (!leaving || !element) return;
    const root = element.getRootNode() as Document | ShadowRoot;
    if (element.contains(root.activeElement)) chipOf(root, module)?.focus();
  }, [pane, module, leaving]);
}

/** The module's name, its count, the word for all its points, and what closes the pane */
function PaneHead({ group, children }: { readonly group: PointGroup; readonly children?: ReactNode }): ReactElement {
  const model = useModel();
  const toggleAll = useToggleAll();
  const { label, points } = group;
  const led = ledOf(points);
  return (
    <>
      <span className="dbg-label">{label}</span>
      <PointCount points={points} />
      <Word
        size="sm"
        lamp={led}
        pressed={pressedOf(led)}
        topic="modules"
        label={`All ${label} points, ${LED_TEXT[led]}`}
        hint={`Turn all ${label} points ${led === "off" ? "on" : "off"}`}
        onClick={() => toggleAll(group)}
      >
        All
      </Word>
      {children}
      <Key label={`Close ${label} points`} className="dbg-square dbg-pane-close" onClick={() => model.set({ openModule: null })}>
        <CloseIcon />
      </Key>
    </>
  );
}

interface PaneProps {
  readonly group: PointGroup;
  readonly leaving: boolean;
}

/**
 * A shelf above the module's word, or below it on `top`, its near edge open over the word. Beside a vertical rail it
 * stands clear of it, level with the word, and closes once the rail has scrolled the word out of view. It stands
 * outside the tray's row, so that nothing there moves or clips it, and is placed by what the word measures.
 */
function Popover({ group, leaving }: PaneProps): ReactElement {
  const model = useModel();
  const { edge } = useView();
  const shelf = useRef<HTMLDivElement>(null);
  const neck = useRef<HTMLSpanElement>(null);
  useReturnFocus(shelf, group.id, leaving);

  const place = (): void => {
    const element = shelf.current;
    const within = element?.parentElement;
    const chip = element && chipOf(element.getRootNode() as Document | ShadowRoot, group.id);
    if (!element || !within || !chip) return;
    const box = within.getBoundingClientRect();
    const word = chip.getBoundingClientRect();
    if (isVertical(edge)) {
      // A row with no height isn't laid out, and hides nothing
      const rail = within.querySelector(".dbg-tray-row")?.getBoundingClientRect();
      if (rail && rail.height > 0 && (word.bottom <= rail.top || word.top >= rail.bottom)) {
        // It would stand beside another module's word. It closes where it is, and the rail stays where it is.
        if (leaving) return;
        const focused = (element.getRootNode() as Document | ShadowRoot).activeElement;
        if (element.contains(focused)) chip.focus({ preventScroll: true });
        model.set({ openModule: null });
        return;
      }
    }
    const height = (room: number): void => {
      element.style.maxHeight = `${Math.max(96, Math.min(POPOVER_HEIGHT_PX, room))}px`;
    };
    // What an edge before this one has set
    element.style.left = element.style.top = element.style.bottom = "";
    if (isVertical(edge)) {
      // The stylesheet puts it on the rail's inner side. Kept within the window from its head to its foot.
      height(window.innerHeight - 2 * GAP_PX);
      const top = Math.min(word.top - box.top, box.height - element.offsetHeight - GAP_PX);
      element.style.top = `${Math.max(GAP_PX, top)}px`;
      return;
    }
    const at = word.left - box.left;
    const left = Math.max(GAP_PX, Math.min(at, box.width - element.offsetWidth - GAP_PX));
    element.style.left = `${left}px`;
    // Over the word's near edge by a pixel, so the two are one outline
    if (edge === "top") {
      element.style.top = `${word.bottom - box.top - 1}px`;
      height(window.innerHeight - word.bottom - GAP_PX);
    } else {
      element.style.bottom = `${box.bottom - word.top - 1}px`;
      height(word.top - GAP_PX);
    }
    if (neck.current) {
      neck.current.style.left = `${at - left}px`;
      neck.current.style.width = `${word.width}px`;
    }
  };
  // Before every paint: a module may have come or gone beside it
  const latest = useRef(place);
  useLayoutEffect(() => {
    latest.current = place;
    place();
  });
  // And where its word moves under it: the window resized, or the tray's rail scrolled
  useEffect(() => {
    const row = shelf.current?.parentElement?.querySelector(".dbg-tray-row");
    const follow = (): void => latest.current();
    window.addEventListener("resize", follow);
    row?.addEventListener("scroll", follow, true);
    return () => {
      window.removeEventListener("resize", follow);
      row?.removeEventListener("scroll", follow, true);
    };
  }, []);

  // A press anywhere else closes it; a module's word is the pane's own
  useEffect(() => {
    if (leaving) return;
    const onPointerDown = (event: PointerEvent): void => {
      const isOwn = event
        .composedPath()
        .some((target) => target === shelf.current || (target instanceof HTMLElement && target.dataset.dbgModule !== undefined));
      if (!isOwn) model.set({ openModule: null });
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [leaving, model]);

  return (
    <div ref={shelf} className="dbg-popover" role="group" aria-label={`${group.label} points`} data-leaving={leaving || undefined} inert={leaving}>
      <header className="dbg-popover-head">
        <PaneHead group={group} />
      </header>
      <div className="dbg-popover-rows">
        {group.points.map((point) => (
          <PointSwitch key={point.id} point={point} described block />
        ))}
      </div>
      <span ref={neck} className="dbg-popover-neck" aria-hidden="true" />
    </div>
  );
}

export function ModulePopover({ groups }: { readonly groups: readonly PointGroup[] }): ReactElement | null {
  const pane = usePane("popover", groups);
  return pane ? <Popover key={pane.group.id} {...pane} /> : null;
}

function Strip({ group, leaving }: PaneProps): ReactElement {
  const strip = useRef<HTMLElement>(null);
  useReturnFocus(strip, group.id, leaving);
  return (
    <section ref={strip} className="dbg-module-strip" aria-label={`${group.label} points`} data-leaving={leaving || undefined} inert={leaving}>
      <div>
        <div className="dbg-module-strip-row">
          <PaneHead group={group}>
            <WordDivider />
            <div className="dbg-module-strip-points">
              {group.points.map((point) => (
                <PointSwitch key={point.id} point={point} />
              ))}
            </div>
          </PaneHead>
        </div>
      </div>
    </section>
  );
}

/** Above the tray, over the panel's whole width */
export function ModuleStrip({ groups }: { readonly groups: readonly PointGroup[] }): ReactElement | null {
  const pane = usePane("strip", groups);
  return pane ? <Strip {...pane} /> : null;
}
