/**
 * The demo's cart: a tiny external store, shaped like a zustand one so that `zustandAdapter` fits it. Demo 07
 * shows it and attaches it to the log; demo 06 changes it as its "act".
 */

export interface Cart {
  readonly qty: number;
  readonly coupon: string | null;
  readonly total: number;
}

export const COUPON = "SAVE10";
export const MIN_QTY = 1;
export const MAX_QTY = 9;
const UNIT_PRICE = 40;

/** The coupon takes a tenth off */
const priced = (qty: number, coupon: string | null): Cart => {
  const full = qty * UNIT_PRICE;
  return { qty, coupon, total: coupon ? full - full / 10 : full };
};

let cart = priced(2, null);
const listeners = new Set<() => void>();

function set(qty: number, coupon: string | null): void {
  if (qty === cart.qty && coupon === cart.coupon) return;
  cart = priced(qty, coupon);
  for (const listener of [...listeners]) listener();
}

export const cartStore = {
  getState: (): Cart => cart,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  setQty: (qty: number): void => set(Math.min(MAX_QTY, Math.max(MIN_QTY, qty)), cart.coupon),
  setCoupon: (coupon: string | null): void => set(cart.qty, coupon),
};
