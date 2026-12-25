/**
 * What a panel in a shadow root has to do by itself. Both listen on the window on the way down, ahead of any handler of
 * the app's, and go by `composedPath`: outside the shadow root an event's `target` is only the host.
 */
import { type RefObject, useEffect } from "react";
import { isEditable } from "../panel/shortcuts";

/** By the letter, or by the key's place where the layout has no Latin letters */
const isSelectAll = ({ key, code, ctrlKey, metaKey, altKey, shiftKey }: KeyboardEvent): boolean =>
  (ctrlKey || metaKey) && !altKey && !shiftKey && (/^[a-z]$/i.test(key) ? key.toLowerCase() === "a" : code === "KeyA");

/** `ShadowRoot.getSelection` is Chromium's; elsewhere the window's selection reaches into a shadow root */
function selectionIn(root: Node): Selection | null {
  const own = (root as Partial<Pick<Document, "getSelection">>).getSelection;
  return typeof own === "function" ? own.call(root as Document) : window.getSelection();
}

/**
 * Cmd/Ctrl+A anywhere in the panel selects what the container holds, and nothing of the page. In a text field it stays
 * the field's. Outside a shadow root only the container itself counts. A press that focuses nothing (any button, in
 * Safari) leaves the key to the body: then it goes by where that press was, until the focus goes elsewhere.
 */
export function useLogsSelection(containerRef: RefObject<HTMLElement | null>, enabled = true): void {
  useEffect(() => {
    if (!enabled) return;
    let pressedHere = false;
    const isHere = (container: HTMLElement, event: Event): boolean => {
      const root = container.getRootNode();
      return event.composedPath().includes(root === document ? container : root);
    };
    const onPointerDown = (event: PointerEvent): void => {
      pressedHere = !!containerRef.current && isHere(containerRef.current, event);
    };
    const onFocusIn = (event: FocusEvent): void => {
      if (!containerRef.current || !isHere(containerRef.current, event)) pressedHere = false;
    };
    const onBlur = (): void => {
      pressedHere = false;
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      const container = containerRef.current;
      if (!container || !isSelectAll(event)) return;
      const target = event.composedPath()[0];
      const unfocused = target === document.body || target === document.documentElement;
      if (!(isHere(container, event) || (unfocused && pressedHere)) || isEditable(target)) return;
      event.preventDefault();
      event.stopPropagation();
      selectionIn(container.getRootNode())?.setBaseAndExtent(container, 0, container, container.childNodes.length);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("focusin", onFocusIn, true);
    window.addEventListener("blur", onBlur);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("focusin", onFocusIn, true);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [containerRef, enabled]);
}

/** Calls `onClose` for a press anywhere but in the host, its shadow root included */
export function useClickOutside(
  hostRef: RefObject<Element | null>,
  onClose: (event: PointerEvent) => void,
  enabled = true,
): void {
  useEffect(() => {
    if (!enabled) return;
    const onPointerDown = (event: PointerEvent): void => {
      const host = hostRef.current;
      if (host && !event.composedPath().includes(host)) onClose(event);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [hostRef, onClose, enabled]);
}
