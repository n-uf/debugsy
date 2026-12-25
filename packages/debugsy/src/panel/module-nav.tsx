/**
 * The modules in the tray, and the three ways their points open: in place (`capsule`), on a shelf beside the module
 * (`popover`), or in a row across the panel (`strip`). The gestures are the same in all of them: a click on a module
 * switches all its points, holding it opens them, Alt+click leaves only it on, and the arrows up and down open it too.
 * A vertical rail has room for neither a capsule nor a strip, so there they all open as a popover.
 */
import { type ReactElement, type ReactNode, type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Side } from "../ui-dom/rect";
import { usePresence } from "../ui-react/hooks";
import { Popover } from "../ui-react/popover";
import { CloseWord, type LampState, Word } from "./controls";
import { useModel, useView } from "./hooks";
import { isOn, isVertical, onIn, paneStyle, type PointGroup, pointGroups, solo, switchPoints } from "./points";

/** As long as the stylesheet's `.dbg-charge` */
const HOLD_MS = 350;
/** As long as the capsule, the strip and the popover take to leave */
const PANE_MS = 180;

type Points = PointGroup["points"];

const LED_TEXT = { led: "all points on", partial: "some points on", off: "all points off" } as const;

/** Lit when all its points are on, half lit when some are */
function ledOf(points: Points): Extract<LampState, "led" | "partial" | "off"> {
  const on = onIn(points);
  return !on ? "off" : on === points.length ? "led" : "partial";
}
/** A word's lamp, what it says of itself, and its name for a screen reader */
const lit = (label: string, points: Points) => {
  const led = ledOf(points);
  return { lamp: led, on: led === "partial" ? "mixed" : led === "led", label: `${label}, ${LED_TEXT[led]}`, topic: "modules" } as const;
};

/** The word of a module in the tray */
const chipOf = (root: ParentNode, module: string): HTMLElement | undefined =>
  [...root.querySelectorAll<HTMLElement>("[data-dbg-module]")].find((chip) => chip.dataset.dbgModule === module);

function useGroups(): readonly PointGroup[] {
  const { live } = useView();
  return useMemo(() => pointGroups(live), [live]);
}

/** Off when any of them is on, as the lamp says */
function useToggleAll(): (group: PointGroup) => void {
  const model = useModel();
  return ({ id, label, points }) => {
    const on = !onIn(points);
    switchPoints(model, `${id}:*`, on);
    model.note(`All ${label} points ${on ? "enabled" : "disabled"}`);
  };
}

/** How many of a module's points are on, and what closes them. As wide with any count, so that nothing beside it moves. */
function CountAndClose({ group: { id, label, points }, children }: { readonly group: PointGroup; readonly children?: ReactNode }): ReactElement {
  const model = useModel();
  return (
    <>
      <span className="dbg-module-count dbg-label" style={{ minWidth: `${String(points.length).length * 2 + 5}ch` }}>
        {onIn(points)}/{points.length} ON
      </span>
      {children}
      <CloseWord
        label={`Close ${label} points`}
        onClick={() => {
          chipOf(model.host.shadowRoot, id)?.focus();
          model.set({ openModule: null });
        }}
      />
    </>
  );
}

/** Each says what it is for beside its name where there is room */
const PointWords = ({ points, described }: { readonly points: Points; readonly described?: boolean }): ReactElement => {
  const model = useModel();
  return (
    <div className="dbg-points">
      {points.map(({ id, label, description }) => {
        const on = isOn(id);
        return (
          <Word
            key={id}
            lamp={on ? "led" : "off"}
            on={on}
            topic="modules"
            title={`${id}: Alt+click for only this one`}
            hint={description ? `${id}: ${description}` : id}
            onClick={(event) => {
              if (event.altKey) return solo(model, id);
              switchPoints(model, id, !on);
              model.note(`${on ? "Disabled" : "Enabled"} ${label}`);
            }}
          >
            {label}
            {described && description ? <span className="dbg-module-desc">{description}</span> : null}
          </Word>
        );
      })}
    </div>
  );
};

/** What closes with the focus in it gives that back to the module's word */
function useReturnFocus(pane: RefObject<HTMLElement | null>, module: string, leaving: boolean): void {
  const { shadowRoot } = useModel().host;
  useLayoutEffect(() => {
    const chip = leaving && chipOf(shadowRoot, module);
    if (chip && chip !== shadowRoot.activeElement && pane.current?.contains(shadowRoot.activeElement)) chip.focus();
  }, [shadowRoot, pane, module, leaving]);
}

interface CellProps {
  readonly group: PointGroup;
  /** Open as a capsule */
  readonly isOpen: boolean;
  /** Its word, which stays the same element whether it is open or not: so does the focus on it */
  readonly children: ReactNode;
}

/** A module's place in the grid: its word, and around it, while it is open as a capsule, its points */
function ModuleCell({ group, isOpen, children }: CellProps): ReactElement {
  const [held, leaving] = usePresence(isOpen, false, PANE_MS);
  const cell = useRef<HTMLDivElement>(null);
  useReturnFocus(cell, group.id, leaving);
  // Where the modules scroll sideways, the whole capsule comes into sight
  useEffect(() => {
    if (isOpen) cell.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [isOpen]);
  if (!held) {
    return (
      <div ref={cell} className="dbg-module">
        {children}
      </div>
    );
  }
  return (
    <div ref={cell} className="dbg-module" data-open="" data-leaving={leaving || undefined} role="group" aria-label={`${group.label} points`}>
      {children}
      <div className="dbg-module-side">
        <CountAndClose group={group} />
      </div>
      <PointWords points={group.points} />
    </div>
  );
}

/** The press on a module's word: a short one is a click, a long one opens the module */
function useHold(onHold: (module: string) => void) {
  const [holding, setHolding] = useState<string | null>(null);
  const hold = useRef<{ timer?: ReturnType<typeof setTimeout>; down?: boolean; fired?: boolean }>({});
  useEffect(() => {
    const { current } = hold;
    return () => clearTimeout(current.timer);
  }, []);
  return {
    holding,
    press(module: string, button: number): void {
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
    end(type: string): void {
      clearTimeout(hold.current.timer);
      setHolding(null);
      // Left or cancelled while down, the press ends in no click. A finger leaves after it is up, before its click.
      if (hold.current.down && type !== "pointerup") hold.current.fired = false;
      hold.current.down = false;
    },
    /** Whether this click only ends a hold. The keyboard's has no detail, and is always meant. */
    swallows(detail: number): boolean {
      const held = !!hold.current.fired && detail !== 0;
      hold.current.fired = false;
      return held;
    },
    /** A new press: an earlier hold has no click left to end it */
    forget: () => void (hold.current.fired = false),
  };
}

/** As wide as what's in it, and it gets there smoothly: the display beside it moves along */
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

/** A word per module with a lamp, two rows high, and a word for every point there is */
export function ModuleNav(): ReactElement | null {
  const model = useModel();
  const view = useView();
  const groups = useGroups();
  const { openModule } = view;
  const style = paneStyle(view);
  const toggleAll = useToggleAll();
  const openOrClose = (module: string): void =>
    model.set({ lastControl: "modules", openModule: model.get().openModule === module ? null : module });
  const hold = useHold(openOrClose);

  const [first, ...rest] = groups;
  if (!first) return null;
  const every = lit("All points", groups.flatMap(({ points }) => points));
  const moduleCell = (group: PointGroup): ReactElement => {
    const { id, label, description, points } = group;
    const end = (event: { readonly type: string }): void => hold.end(event.type);
    return (
      <ModuleCell key={id} group={group} isOpen={style === "capsule" && openModule === id}>
        <Word
          {...lit(label, points)}
          data-dbg-module={id}
          expanded={openModule === id}
          after={<span className="dbg-charge" data-on={hold.holding === id || undefined} />}
          title={`${label}: click to toggle all, hold or ↑ ↓ to open, Alt+click for only this one`}
          hint={`${label}${description ? `: ${description}` : ""} (hold to open)`}
          onPointerDown={(event) => hold.press(id, event.button)}
          onPointerUp={end}
          onPointerCancel={end}
          onPointerLeave={end}
          // A finger held down asks for a menu
          onContextMenu={(event) => event.preventDefault()}
          onKeyDown={(event) => {
            if (!/^Arrow(Up|Down)$/.test(event.key)) return;
            event.preventDefault();
            openOrClose(id);
          }}
          onClick={(event) => (event.altKey ? solo(model, `${id}:*`) : toggleAll(group))}
        >
          {label}
        </Word>
      </ModuleCell>
    );
  };
  const turnsOn = every.lamp !== "led";
  return (
    <Frame>
      <div
        className="dbg-nav"
        role="group"
        aria-label="Modules"
        data-style={style}
        data-capsule={(style === "capsule" && groups.some(({ id }) => id === openModule)) || undefined}
        onPointerDownCapture={hold.forget}
        // The click that ends a hold, on whatever is under the pointer by then: a capsule opens under it
        onClickCapture={(event) => {
          if (!hold.swallows(event.detail)) return;
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        <div className="dbg-set">
          {moduleCell(first)}
          <Word
            {...every}
            hint={`Turn every point ${turnsOn ? "on" : "off"}`}
            onClick={() => {
              switchPoints(model, "*", turnsOn);
              model.note(`All points ${turnsOn ? "enabled" : "disabled"}`);
            }}
          >
            All
          </Word>
        </div>
        <div className="dbg-set dbg-modules">{rest.map(moduleCell)}</div>
      </div>
    </Frame>
  );
}

/** Over a pane: the module's name, its count, the word for all its points, and what closes it */
function PaneHead({ group }: { readonly group: PointGroup }): ReactElement {
  const toggleAll = useToggleAll();
  const { label, points } = group;
  const all = lit(`All ${label} points`, points);
  return (
    <header className="dbg-pane-head">
      <span className="dbg-label">{label}</span>
      <CountAndClose group={group}>
        <Word {...all} hint={`Turn all ${label} points ${all.lamp === "off" ? "on" : "off"}`} onClick={() => toggleAll(group)}>
          All
        </Word>
      </CountAndClose>
    </header>
  );
}

/** The side of its word the shelf stands on: into the page */
const INTO: Readonly<Record<Side, Side>> = { bottom: "top", top: "bottom", right: "left", left: "right" };

/** Beside the module's word, wherever that goes. Closes once the rail has scrolled the word out of view. */
function Shelf({ group, isOpen }: { readonly group: PointGroup; readonly isOpen: boolean }): ReactElement {
  const model = useModel();
  const { edge } = useView();
  const { host } = model;
  const { shadowRoot } = host;
  const { id, label, points } = group;
  // Looked up each time: the word is another element after a move to another edge
  const anchor = useMemo(() => Object.defineProperty({ current: null }, "current", { get: () => chipOf(shadowRoot, id) ?? null }), [shadowRoot, id]);
  useEffect(() => {
    const rail = shadowRoot.querySelector(".dbg-tray");
    if (!isOpen || !rail || !isVertical(edge)) return;
    const look = (): void => {
      const chip = chipOf(shadowRoot, id);
      const word = chip?.getBoundingClientRect();
      const { top, bottom } = rail.getBoundingClientRect();
      if (!word || bottom <= top || (word.bottom > top && word.top < bottom)) return;
      // It would stand beside another module's word. The rail stays where the reader has scrolled it.
      if (shadowRoot.activeElement?.closest(".dbg-popover")) chip!.focus({ preventScroll: true });
      model.set({ openModule: null });
    };
    rail.addEventListener("scroll", look);
    return () => rail.removeEventListener("scroll", look);
  }, [shadowRoot, model, id, edge, isOpen]);
  return (
    <Popover host={host} anchorRef={anchor} open={isOpen} side={INTO[edge]} label={`${label} points`} onClose={() => model.set({ openModule: null })}>
      <PaneHead group={group} />
      <PointWords points={points} described />
    </Popover>
  );
}

/** The open module as a popover or a strip, and past its closing while it animates out */
export function OpenModule(): ReactElement | null {
  const view = useView();
  const groups = useGroups();
  const style = paneStyle(view);
  const id = style === "capsule" ? null : view.openModule;
  const [held, leaving] = usePresence(id !== null, false, PANE_MS);
  const [last, setLast] = useState({ id, style });
  if (id !== null && (id !== last.id || style !== last.style)) setLast({ id, style });
  const strip = useRef<HTMLElement>(null);
  useReturnFocus(strip, last.id ?? "", leaving);
  const group = held && groups.find((each) => each.id === (id ?? last.id));
  if (!group) return null;
  if (last.style === "popover") return <Shelf key={group.id} group={group} isOpen={!leaving} />;
  return (
    <section ref={strip} className="dbg-fold dbg-module-strip" aria-label={`${group.label} points`} data-leaving={leaving || undefined} inert={leaving}>
      <div>
        <PaneHead group={group} />
        <PointWords points={group.points} />
      </div>
    </section>
  );
}

export const NAV_CSS =
  ".dbg-nav-frame{overflow:clip;overflow-clip-margin:3px;transition:width .18s}" +
  ".dbg-nav-frame>div{width:max-content}" +
  ".dbg-nav{display:flex;gap:9px;-webkit-touch-callout:none;user-select:none}" +
  ".dbg-modules{position:relative}" +
  ".dbg-modules::before{content:'';position:absolute;inset:2px auto 2px -5px;width:1px;background:var(--ui-line)}" +
  ".dbg-charge{position:absolute;inset:auto auto 0 0;width:0;height:2px;background:var(--ui-accent)}" +
  ".dbg-charge[data-on]{width:100%;transition:width .35s linear}" +
  ".dbg-nav [aria-expanded=true]{color:var(--ui-accent)}" +
  ".dbg-module>.dbg-word{width:100%}" +
  ".dbg-module[data-open]{display:grid;grid:22px 22px/auto auto;grid-row:span 2;gap:2px 8px;border-radius:2px;background:var(--ui-canvas);box-shadow:0 0 0 1px var(--ui-accent)}" +
  ".dbg-module-side{display:flex;align-items:center;justify-content:space-between;padding-left:6px}" +
  ".dbg-module>.dbg-points{display:grid;grid:22px 22px/auto-flow;grid-area:1/2/3;gap:2px;max-width:min(30vw,480px);overflow:auto hidden;scrollbar-width:none}" +
  ".dbg-module>:not(.dbg-word){animation:dbg-in .18s}" +
  ".dbg-module[data-leaving]>:not(.dbg-word){animation:dbg-gone .18s forwards}" +
  ".dbg-pane-head{display:flex;align-items:center;gap:8px;padding:3px 4px 3px 10px}" +
  ".dbg-pane-head>:last-child{margin-left:auto}" +
  ".dbg-popover .dbg-pane-head{min-width:200px;box-shadow:0 1px var(--ui-line)}" +
  ".dbg-popover .dbg-points{padding:4px}" +
  ".dbg-popover .dbg-points>*{width:100%;height:auto;min-height:24px;white-space:normal}" +
  ".dbg-module-desc{display:block;padding:3px 0;font:11px/1.3 system-ui;letter-spacing:0;text-transform:none;color:var(--ui-dim)}" +
  ".dbg-module-strip>div{display:flex;flex-wrap:wrap;max-height:40vh}" +
  ".dbg-module-strip .dbg-points{display:flex;flex-wrap:wrap}" +
  // Stood up along a rail
  "[data-axis=x] .dbg-nav-frame,[data-axis=x] .dbg-nav-frame>div{width:auto!important}" +
  "[data-axis=x] .dbg-nav{flex-direction:column}" +
  "[data-axis=x] .dbg-modules::before{inset:-5px 0 auto;width:auto;height:1px}" +
  // Too narrow for one row: the modules wrap, or an open capsule scrolls sideways, in a row above all the rest
  "@media(width<720px){[data-axis=y] .dbg-lead{display:contents}[data-axis=y] .dbg-readout{flex-basis:225px}[data-axis=y] .dbg-nav-frame{width:100%!important}[data-axis=y] .dbg-nav-frame>div{width:auto}" +
  "[data-axis=y] .dbg-nav:not([data-capsule])>.dbg-modules{display:flex;flex-wrap:wrap}" +
  ".dbg-nav[data-capsule]{overflow:auto hidden;scrollbar-width:none}.dbg-module>.dbg-points{max-width:none}}";
