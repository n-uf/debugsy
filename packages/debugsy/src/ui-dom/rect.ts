/**
 * Where a floating box goes. Pure numbers, no DOM. `Rect`, `Size`, `Side`, `Axis` and `Align` have the shapes of
 * `@n-uf/placement`'s, so its rects pass here and these pass there, without either depending on the other.
 */

/** A top-left corner and a size, in px of the window */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Size {
  readonly width: number;
  readonly height: number;
}
export type Side = "top" | "right" | "bottom" | "left";
/** `x` runs left to right, `y` top to bottom */
export type Axis = "x" | "y";
/** -1: the start edges (left or top) in line, 0: the centers, 1: the end edges */
export type Align = -1 | 0 | 1;

export interface PlacementInput {
  readonly anchor: Rect;
  /** What the box takes with all the room it wants */
  readonly size: Size;
  readonly viewport: Rect;
  /** The side of the anchor it should be on */
  readonly side: Side;
  /** Along that side. Default -1 */
  readonly align?: Align;
  /** Between the anchor and the box. Default 4 */
  readonly gap?: number;
  /** Kept free along the viewport's edges. Default 8 */
  readonly margin?: number;
  /** Whether it may go to the opposite side where it doesn't fit. Default true */
  readonly flip?: boolean;
  /** Where neither side has this much room, the box covers its anchor rather than get smaller. Default 96 */
  readonly minSize?: number;
}

export interface PlacementResult {
  readonly rect: Rect;
  /** The side it is on */
  readonly side: Side;
  readonly flipped: boolean;
  /** Moved along the anchor's side, or over the anchor, to stay in the viewport */
  readonly slid: boolean;
  /** Smaller than `size`: its content has to scroll */
  readonly resized: boolean;
}

const OPPOSITE: Readonly<Record<Side, Side>> = { top: "bottom", right: "left", bottom: "top", left: "right" };

/** The axis a panel docked to that side is sized along, and a box on it stands off along */
export const axisOf = (side: Side): Axis => (side === "left" || side === "right" ? "x" : "y");

const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, value));

/** `rect` moved, not resized, to lie `margin` inside the viewport. One larger than that keeps its top-left corner. */
export const clampToViewport = (rect: Rect, viewport: Rect, margin = 0): Rect => ({
  x: clamp(rect.x, viewport.x + margin, viewport.x + viewport.width - margin - rect.width),
  y: clamp(rect.y, viewport.y + margin, viewport.y + viewport.height - margin - rect.height),
  width: rect.width,
  height: rect.height,
});

/**
 * Beside the anchor, on the side asked for if it fits there; else on the opposite side if it fits there; else on the
 * one with more room, cut to it. Then it slides along the anchor until it is all in the viewport.
 */
export function computePlacement(input: PlacementInput): PlacementResult {
  const { anchor, size, viewport, side: wanted, align = -1, gap = 4, margin = 8, flip = true, minSize = 96 } = input;
  const across = axisOf(wanted) === "x";
  const free = {
    left: anchor.x - gap - (viewport.x + margin),
    right: viewport.x + viewport.width - margin - (anchor.x + anchor.width + gap),
    top: anchor.y - gap - (viewport.y + margin),
    bottom: viewport.y + viewport.height - margin - (anchor.y + anchor.height + gap),
  };
  const wants = across ? size.width : size.height;
  const other = OPPOSITE[wanted];
  const side = flip && wants > free[wanted] && (wants <= free[other] || free[other] > free[wanted]) ? other : wanted;

  const width = Math.max(0, Math.min(size.width, viewport.width - 2 * margin, across ? Math.max(free[side], minSize) : Infinity));
  const height = Math.max(0, Math.min(size.height, viewport.height - 2 * margin, across ? Infinity : Math.max(free[side], minSize)));
  const along = (start: number, length: number, own: number): number => start + ((length - own) * (align + 1)) / 2;
  const at: Rect = {
    x: side === "left" ? anchor.x - gap - width : side === "right" ? anchor.x + anchor.width + gap : along(anchor.x, anchor.width, width),
    y: side === "top" ? anchor.y - gap - height : side === "bottom" ? anchor.y + anchor.height + gap : along(anchor.y, anchor.height, height),
    width,
    height,
  };
  const rect = clampToViewport(at, viewport, margin);
  return {
    rect,
    side,
    flipped: side !== wanted,
    slid: rect.x !== at.x || rect.y !== at.y,
    resized: width < size.width || height < size.height,
  };
}
