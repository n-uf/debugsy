"use client";

import { attachStore, type DebugSpan, dsy, type ErrorEvent, type StoreEvent } from "@n-uf/debugsy";
import { zustandAdapter } from "@n-uf/debugsy/collectors";
import { captureBoundaryError } from "@n-uf/debugsy/react";
import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { cartStore, COUPON, MAX_QTY, MIN_QTY } from "../_lib/cart-store";
import { checkout, recordedBy, valueText } from "../_lib/register-demo-modules";
import { type Bar, spanBars } from "../_lib/span-bars";
import { DemoButton, DemoCard, DemoStatus, IS_PROD, useDemo } from "./demo-parts";

const ms = (n: number): string => `${n.toFixed(1)} ms`;

// =============================================================================
// 07 · Store mutation diff
// =============================================================================

const CART_FIELDS = ["qty", "coupon", "total"] as const;

/** The cart's last change as the log holds it, so Reset log empties the readout too */
const lastCartChange = (): StoreEvent | undefined =>
  dsy
    .getSnapshot()
    .events.filter((e): e is StoreEvent => e.kind === "store" && e.store === "cart")
    .at(-1);

const noChange = (): undefined => undefined;

export function StoreCard(): React.ReactElement {
  const cart = useSyncExternalStore(cartStore.subscribe, cartStore.getState, cartStore.getState);
  const change = useSyncExternalStore(dsy.subscribe, lastCartChange, noChange);
  useEffect(() => attachStore(zustandAdapter(cartStore, { name: "cart" })), []);

  const addOne = (): void => cartStore.setQty(cartStore.getState().qty + 1);
  const removeOne = (): void => cartStore.setQty(cartStore.getState().qty - 1);
  const toggleCoupon = (): void => cartStore.setCoupon(cartStore.getState().coupon ? null : COUPON);

  const { cardRef, runs, start } = useDemo("store", addOne);
  return (
    <DemoCard
      id="store"
      num="07"
      title="Store mutation diff"
      target="Stream"
      cardRef={cardRef}
      runs={runs}
      about={
        <>
          <code>attachStore</code> follows an external store and logs what each change did, field by field, before and
          after.
        </>
      }
      actions={
        <>
          <DemoButton id="cart-add" primary disabled={cart.qty >= MAX_QTY} onClick={() => start(addOne)}>
            Add one
          </DemoButton>
          <DemoButton id="cart-remove" disabled={cart.qty <= MIN_QTY} onClick={() => start(removeOne)}>
            Remove one
          </DemoButton>
          <DemoButton id="cart-coupon" onClick={() => start(toggleCoupon)}>
            <span className="g-demo-coupon">
              {cart.coupon ? "Remove" : "Apply"} {COUPON}
            </span>
          </DemoButton>
        </>
      }
    >
      <div className="g-demo-widget">
        <code>cartStore</code>
        <span>
          {cart.qty} × seat{cart.coupon ? ` · ${cart.coupon}` : ""}
        </span>
        <span className="g-demo-num-out">
          total <b>{cart.total}</b> USD
        </span>
      </div>
      <table className="g-demo-kv is-diff" aria-label="Latest store change">
        <thead>
          <tr>
            <th scope="col">Field</th>
            <th scope="col">Before</th>
            <th scope="col">After</th>
          </tr>
        </thead>
        <tbody>
          {CART_FIELDS.map((key) => {
            const field = change?.changes.find((c) => c.key === key);
            return (
              <tr key={key} className={field ? "is-changed" : undefined}>
                <th scope="row">{key}</th>
                <td>
                  <span key={change?.seq} className="g-demo-in">
                    {field ? valueText(field.from) : "–"}
                  </span>
                </td>
                <td className="is-stored">
                  <span key={change?.seq} className="g-demo-in">
                    {field ? valueText(field.to) : "–"}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <DemoStatus>
        {change
          ? `Logged: ${change.changes.map((c) => c.key).join(", ")} changed${IS_PROD ? " (values are hidden in production)" : ""}`
          : runs > 0
            ? "No cart change in the log: Reset log empties it and turns the points back on"
            : "Not run yet"}
      </DemoStatus>
    </DemoCard>
  );
}

// =============================================================================
// 08 · Checkout waterfall
// =============================================================================

const PARENT_SPAN = "checkout-waterfall";

/** When each step starts after the parent and how long it waits: they overlap, as real requests do */
const STEPS = [
  { name: "validate-cart", at: 0, took: 18 },
  { name: "calculate-tax", at: 10, took: 28 },
  { name: "authorize-payment", at: 24, took: 42 },
] as const;

const WATERFALL_ROWS: readonly string[] = [PARENT_SPAN, ...STEPS.map((s) => s.name)];

export function WaterfallCard(): React.ReactElement {
  const [bars, setBars] = useState<readonly Bar[] | null>(null);
  const runIdRef = useRef(0);
  const timersRef = useRef(new Set<number>());
  /** In the order they opened: the parent first */
  const openSpansRef = useRef(new Set<DebugSpan>());

  /** Stops the run in flight: its timers never fire, and no span is left open */
  const cancelRun = useCallback((): void => {
    runIdRef.current++;
    for (const id of timersRef.current) window.clearTimeout(id);
    timersRef.current.clear();
    // Newest first, so the children end before their parent
    for (const span of [...openSpansRef.current].reverse()) span.end();
    openSpansRef.current.clear();
  }, []);
  useEffect(() => () => cancelRun(), [cancelRun]);

  const quoteOrder = (): void => {
    cancelRun();
    const runId = runIdRef.current;
    const later = (run: () => void, delay: number): void => {
      const id = window.setTimeout(() => {
        timersRef.current.delete(id);
        if (runId === runIdRef.current) run();
      }, delay);
      timersRef.current.add(id);
    };
    const opened = (span: DebugSpan): DebugSpan => {
      openSpansRef.current.add(span);
      return span;
    };
    const ended = (span: DebugSpan, result?: Parameters<DebugSpan["end"]>[0]): void => {
      openSpansRef.current.delete(span);
      span.end(result);
    };

    const before = dsy.getSnapshot().nextSeq - 1;
    const quote = opened(checkout.quote.span(PARENT_SPAN, { items: 3 }));
    let open: number = STEPS.length;
    for (const step of STEPS) {
      later(() => {
        const child = opened(quote.child(step.name));
        later(() => {
          ended(child);
          if (--open > 0) return;
          ended(quote, { data: { total: 144 } });
          setBars(spanBars(dsy.getSnapshot(before).events, quote.traceId));
        }, step.took);
      }, step.at);
    }
  };

  const { cardRef, runs, start } = useDemo("waterfall", quoteOrder);
  const t0 = bars?.[0]?.from ?? 0;
  const total = Math.max(1, ...(bars ?? []).map((b) => b.from + b.took - t0));
  return (
    <DemoCard
      id="waterfall"
      num="08"
      title="Checkout waterfall"
      target="Stream · Timeline"
      cardRef={cardRef}
      runs={runs}
      about={
        <>
          A parent <code>span</code> with three <code>child</code> spans that overlap. In the stream, switch List to
          Timeline.
        </>
      }
      actions={
        <DemoButton id="run-waterfall" primary onClick={() => start(quoteOrder)}>
          Quote the order
        </DemoButton>
      }
    >
      <ul className="g-demo-bars is-waterfall">
        {WATERFALL_ROWS.map((name) => {
          const bar = bars?.find((b) => b.name === name);
          return (
            <li key={name} className={name === PARENT_SPAN ? "is-parent" : undefined}>
              <span>{name}</span>
              <span className="g-demo-track" aria-hidden="true">
                <i
                  style={{
                    transform: bar
                      ? `translateX(${((bar.from - t0) / total) * 100}%) scaleX(${bar.took / total})`
                      : "scaleX(0)",
                  }}
                />
              </span>
              <b>{bar ? ms(bar.took) : "–"}</b>
            </li>
          );
        })}
      </ul>
      <DemoStatus>
        {bars === null
          ? "Not run yet"
          : bars.length > 0
            ? `${bars.length} spans in one trace, ${ms(total)} end to end`
            : "Nothing recorded: Reset log turns the points back on"}
      </DemoStatus>
    </DemoCard>
  );
}

// =============================================================================
// 09 · Crash survival
// =============================================================================

/** Throws while rendering when told to, as a component with a bad record would */
function ReceiptWidget({ crash }: { readonly crash: boolean }): React.ReactElement {
  if (crash) {
    const error = new Error("receipt line 2 has no price");
    error.name = "ReceiptError";
    throw error;
  }
  return (
    <div className="g-demo-widget g-demo-receipt g-demo-in">
      <code>{"<ReceiptWidget />"}</code>
      <span>3 lines · 144 USD</span>
      <span className="g-demo-num-out">rendered</span>
    </div>
  );
}

class ReceiptBoundary extends React.Component<
  {
    readonly fallback: React.ReactNode;
    readonly onCaught: (error: unknown, info: React.ErrorInfo) => void;
    readonly children: React.ReactNode;
  },
  { readonly failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    this.props.onCaught(error, info);
  }

  override render(): React.ReactNode {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

export function CrashCard(): React.ReactElement {
  const [crash, setCrash] = useState(false);
  /** A new boundary after each reset */
  const [attempt, setAttempt] = useState(0);
  const [caught, setCaught] = useState<ErrorEvent | "unrecorded" | null>(null);
  /** The panel's `data-dock`; false where it isn't on the page, null until looked at */
  const [dock, setDock] = useState<string | false | null>(null);

  // Read off the page, not assumed, and followed while the receipt is down: the panel is outside the boundary
  useEffect(() => {
    if (!crash) return;
    const observer = new MutationObserver(() => read());
    const read = (): void => {
      const host = document.querySelector<HTMLElement>("debugsy-host");
      if (host) observer.observe(host, { attributes: true, attributeFilter: ["data-dock"] });
      setDock(host ? (host.dataset.dock ?? "") : false);
    };
    // A phone or tablet mounts the panel only now that a demo has asked for it
    observer.observe(document.body, { childList: true });
    read();
    return () => observer.disconnect();
  }, [crash]);

  const breakReceipt = (): void => setCrash(true);
  const onCaught = (error: unknown, info: React.ErrorInfo): void => {
    const events = recordedBy(() => captureBoundaryError(error, info));
    setCaught(events.filter((e): e is ErrorEvent => e.kind === "error").at(-1) ?? "unrecorded");
  };
  const reset = (): void => {
    checkout.payment.success("receipt widget reset");
    setCrash(false);
    setCaught(null);
    setDock(null);
    setAttempt((n) => n + 1);
  };

  const { cardRef, runs, start } = useDemo("crash", breakReceipt);
  const panel =
    dock === null
      ? ""
      : dock === false
        ? " The panel is not on the page."
        : dock
          ? ` Panel still mounted (${dock}).`
          : " Panel still mounted.";
  return (
    <DemoCard
      id="crash"
      num="09"
      title="Crash survival"
      target="Errors"
      cardRef={cardRef}
      runs={runs}
      about={
        <>
          A component throws while rendering. A local error boundary shows a fallback and logs it with{" "}
          <code>captureBoundaryError</code>; the panel stays.
        </>
      }
      actions={
        <DemoButton id="crash-receipt" primary disabled={crash} onClick={() => start(breakReceipt)}>
          Crash the receipt
        </DemoButton>
      }
    >
      <ReceiptBoundary
        key={attempt}
        onCaught={onCaught}
        fallback={
          <div className="g-demo-widget g-demo-receipt is-failed g-demo-in">
            <span>Receipt unavailable. The rest of the page works.</span>
            <button type="button" id="reset-receipt" className="g-btn" onClick={reset}>
              Reset
            </button>
          </div>
        }
      >
        <ReceiptWidget crash={crash} />
      </ReceiptBoundary>
      <DemoStatus tone={caught ? "error" : "calm"}>
        {caught === null
          ? attempt > 0
            ? "Recovered: the receipt renders again"
            : "Not run yet"
          : caught === "unrecorded"
            ? `Caught, not recorded: Reset log turns the points back on.${panel}`
            : `Caught: ${caught.message}${IS_PROD ? " (its text is hidden in production)" : ""}.${panel}`}
      </DemoStatus>
    </DemoCard>
  );
}
