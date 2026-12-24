"use client";

import {
  attachStore,
  type ChangeVerdict,
  computeChangeVerdict,
  type DebugEvent,
  dsy,
  type ErrorEvent,
  exportTrace,
  type LogEvent,
  type RenderEvent,
} from "@n-uf/debugsy";
import { zustandAdapter } from "@n-uf/debugsy/collectors";
import {
  captureBoundaryError,
  DebugsyProfiler,
  type RenderAlertReport,
  useRenderTracker,
  useWhyRendered,
} from "@n-uf/debugsy/react";
import type React from "react";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { briefOf, diffSince } from "../_lib/agent-brief";
import { COUPON, promoStore } from "../_lib/cart-store";
import { checkout, demo, recordedBy, valueText } from "../_lib/register-demo-modules";
import { type Bar, inTimeOrder, spanBars } from "../_lib/span-bars";
import { DemoButton, DemoCard, DemoStatus, IS_PROD, ProdBadge, useCommitCount, useDemo, useTimers } from "./demo-parts";

const ms = (n: number): string => `${n.toFixed(1)} ms`;

const isRender = (e: DebugEvent): e is RenderEvent => e.kind === "render";
const isError = (e: DebugEvent): e is ErrorEvent => e.kind === "error";
const isLog = (e: DebugEvent): e is LogEvent => e.kind === "log";

/** A render demo shows in the Renders tab in development; in production its summary is a line in the stream. */
const RENDERS_TAB = IS_PROD ? "Stream" : "Renders";

// =============================================================================
// 01 · Avoidable re-render
// =============================================================================

interface Order {
  readonly items: readonly { readonly name: string; readonly qty: number; readonly price: number }[];
  readonly filters: { readonly currency: string; readonly discount: number };
}

const FIRST_ORDER: Order = {
  items: [
    { name: "Keyboard", qty: 1, price: 90 },
    { name: "Cable", qty: 2, price: 8 },
  ],
  filters: { currency: "USD", discount: 10 },
};

const startCheckout = (): void => checkout.cart.info("checkout");

/** Memoised, so it renders only when a prop changes: a new object with the same content is enough. */
const OrderSummaryCard = memo(function OrderSummaryCard({
  items,
  filters,
  onCheckout,
}: Order & { readonly onCheckout: () => void }): React.ReactElement {
  useWhyRendered("OrderSummaryCard", { items, filters, onCheckout });
  const renders = useCommitCount();
  const total = items.reduce((sum, i) => sum + i.qty * i.price, 0) - filters.discount;
  return (
    <div className="g-demo-widget">
      <code>{"<OrderSummaryCard />"}</code>
      <span>
        {items.reduce((n, i) => n + i.qty, 0)} items · {total} {filters.currency}
      </span>
      <span className="g-demo-num-out">
        renders: <b ref={renders} />
      </span>
    </div>
  );
});

type Verdicts = readonly { readonly key: "items" | "filters"; readonly verdict: ChangeVerdict | null }[];

const verdictsText = (verdicts: Verdicts): string =>
  verdicts
    .filter((v) => v.verdict)
    .map((v) => `${v.key} ${v.verdict}`)
    .join(", ");

const isAvoidable = (verdicts: Verdicts): boolean =>
  verdicts.every((v) => v.verdict === null || v.verdict === "equal-recreated");

export function AvoidableCard(): React.ReactElement {
  const [order, setOrder] = useState(FIRST_ORDER);
  const [last, setLast] = useState<Verdicts | null>(null);

  const pass = (next: Order): void => {
    const verdicts: Verdicts = [
      { key: "items", verdict: computeChangeVerdict(order.items, next.items) },
      { key: "filters", verdict: computeChangeVerdict(order.filters, next.filters) },
    ];
    setOrder(next);
    setLast(verdicts);
    if (IS_PROD) {
      demo.renders.info(
        `OrderSummaryCard: ${verdictsText(verdicts)}${isAvoidable(verdicts) ? " (avoidable)" : ""}. useWhyRendered is a no-op in production; computeChangeVerdict says this`,
        { component: "OrderSummaryCard", avoidable: isAvoidable(verdicts), verdicts },
      );
    }
  };
  const passFresh = (): void => pass({ items: order.items.map((i) => ({ ...i })), filters: { ...order.filters } });
  const passChanged = (): void =>
    pass({ ...order, items: order.items.map((i, at) => (at === 0 ? { ...i, qty: (i.qty % 9) + 1 } : i)) });

  const { cardRef, runs, start } = useDemo("avoidable", passFresh);
  return (
    <DemoCard
      id="avoidable"
      num="01"
      title="Avoidable re-render"
      target={RENDERS_TAB}
      cardRef={cardRef}
      runs={runs}
      about={
        <>
          <code>useWhyRendered</code> compares each prop with the last commit. New objects with the same content still
          render a memoised component.
        </>
      }
      actions={
        <>
          <DemoButton id="pass-fresh-props" primary onClick={() => start(passFresh)}>
            Pass fresh {"{ }"} (same content)
          </DemoButton>
          <DemoButton id="change-real-value" onClick={() => start(passChanged)}>
            Change real value
          </DemoButton>
        </>
      }
    >
      <ProdBadge>
        Renders stays quiet in this production build. <code>computeChangeVerdict</code> still logs to Stream.
      </ProdBadge>
      <OrderSummaryCard items={order.items} filters={order.filters} onCheckout={startCheckout} />
      <DemoStatus tone={last && isAvoidable(last) ? "warn" : "calm"}>
        {last
          ? `${verdictsText(last)}: ${isAvoidable(last) ? "an avoidable render" : "a render that was needed"}`
          : "Not run yet"}
      </DemoStatus>
    </DemoCard>
  );
}

// =============================================================================
// 02 · Render storm
// =============================================================================

const BURST = 8;
const BURST_GAP_MS = 25;
const WINDOW_MS = 1000;
const MAX_RENDERS = 6;
/** The meter's right end */
const METER_MAX = 16;
const FILTERS = ["All", "New", "Sale", "In stock"];

const FilterBar = memo(function FilterBar({
  tick,
  onCommit,
  onExcessive,
}: {
  readonly tick: number;
  readonly onCommit: () => void;
  readonly onExcessive: (report: RenderAlertReport) => void;
}): React.ReactElement {
  const { highlightRef } = useRenderTracker("FilterBar", {
    maxRendersInWindow: MAX_RENDERS,
    windowMs: WINDOW_MS,
    highlight: true,
    onExcessive,
  });
  useEffect(() => {
    if (tick > 0) onCommit();
  }, [tick, onCommit]);
  return (
    <div className="g-demo-widget" ref={highlightRef}>
      <code>{"<FilterBar />"}</code>
      <span className="g-demo-chips">
        {FILTERS.map((name, i) => (
          <i key={name} className={i === tick % FILTERS.length ? "is-on" : undefined}>
            {name}
          </i>
        ))}
      </span>
    </div>
  );
});

export function StormCard(): React.ReactElement {
  const [tick, setTick] = useState(0);
  const [rate, setRate] = useState(0);
  const [warned, setWarned] = useState<number | null>(null);
  const commits = useRef<number[]>([]);
  const later = useTimers();

  const count = useCallback((): number => {
    const since = performance.now() - WINDOW_MS;
    commits.current = commits.current.filter((at) => at > since);
    return commits.current.length;
  }, []);
  const onCommit = useCallback((): void => {
    commits.current.push(performance.now());
    setRate(count());
    // Each commit leaves the window on its own, so the meter runs down as it filled
    later(() => setRate(count()), WINDOW_MS + 20);
  }, [count, later]);
  const onExcessive = useCallback((report: RenderAlertReport): void => {
    if (report.kind === "renders") setWarned(report.count);
  }, []);

  const burst = (): void => {
    for (let i = 1; i <= BURST; i++) {
      // Its own commit each time: React would join updates that come while it's busy
      later(() => flushSync(() => setTick((t) => t + 1)), i * BURST_GAP_MS);
    }
    if (!IS_PROD) return;
    later(
      () => {
        const renders = count();
        if (renders <= MAX_RENDERS) return;
        setWarned(renders);
        demo.renders.warn(
          `FilterBar: ${renders} renders within ${WINDOW_MS} ms. useRenderTracker is a no-op in production; the demo counted these`,
          { component: "FilterBar", renders, windowMs: WINDOW_MS, maxRendersInWindow: MAX_RENDERS },
        );
      },
      (BURST + 1) * BURST_GAP_MS,
    );
  };

  const { cardRef, runs, start } = useDemo("storm", burst);
  return (
    <DemoCard
      id="storm"
      num="02"
      title="Render storm"
      target={RENDERS_TAB}
      cardRef={cardRef}
      runs={runs}
      about={
        <>
          <code>useRenderTracker</code> counts commits and warns past a limit, here {MAX_RENDERS} in a second. In
          development each one flashes an outline.
        </>
      }
      actions={
        <DemoButton id="render-burst" primary onClick={() => start(burst)}>
          Trigger {BURST}× render burst
        </DemoButton>
      }
    >
      <ProdBadge>Renders stays quiet in this production build. The demo counts the commits and logs to Stream.</ProdBadge>
      <FilterBar tick={tick} onCommit={onCommit} onExcessive={onExcessive} />
      <div className={`g-demo-meter${rate > MAX_RENDERS ? " is-over" : ""}`}>
        <span className="g-demo-track" aria-hidden="true">
          <i style={{ transform: `scaleX(${Math.min(rate, METER_MAX) / METER_MAX})` }} />
          <u style={{ left: `${(MAX_RENDERS / METER_MAX) * 100}%` }} />
        </span>
        <span className="g-demo-num-out">
          <b>{rate}</b> renders / 1s
        </span>
      </div>
      <DemoStatus tone={warned === null ? "calm" : "warn"}>
        {warned === null ? "Not run yet" : `Warned: ${warned} renders within ${WINDOW_MS} ms, over the limit of ${MAX_RENDERS}`}
      </DemoStatus>
    </DemoCard>
  );
}

// =============================================================================
// 03 · Secret redaction
// =============================================================================

// Made up, and put together here so that no secret scanner takes the source for a leak
const FAKE_BEARER = ["Bearer eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiI0MiJ9", "sig"].join(".");
const SENT_MESSAGE = `charge with ${FAKE_BEARER}`;
const SENT = {
  apiKey: ["sk", "live", "9f8a7b6c5d4e3f2a1b0c"].join("_"),
  authorization: FAKE_BEARER,
  password: "demo-only-pass-42",
  userId: 42,
  requestId: "req_8841",
} as const;
const SENT_KEYS = Object.keys(SENT) as (keyof typeof SENT)[];

const isRedacted = (text: string): boolean => text.includes("[REDACTED]");

export function RedactCard(): React.ReactElement {
  const [stored, setStored] = useState<LogEvent | null>(null);

  const send = (): void => {
    const events = recordedBy(() => checkout.payment.info(SENT_MESSAGE, SENT));
    setStored(events.find(isLog) ?? null);
  };

  const { cardRef, runs, start } = useDemo("redact", send);
  const data = stored?.data;
  const fields = typeof data === "object" && data !== null && data.$t === "object" ? new Map(data.entries) : null;
  const cell = (text: string): React.ReactElement => (
    <td className={`is-stored${isRedacted(text) ? " is-redacted" : ""}`}>{text || "-"}</td>
  );
  return (
    <DemoCard
      id="redact"
      num="03"
      title="Secret redaction"
      target="Stream"
      cardRef={cardRef}
      runs={runs}
      about="A secret goes by its key name or by its pattern, even inside a message, before the event is stored. These are made up."
      actions={
        <DemoButton id="log-payload" primary onClick={() => start(send)}>
          Log payload with secrets
        </DemoButton>
      }
    >
      <table className="g-demo-kv">
        <thead>
          <tr>
            <th scope="col">Field</th>
            <th scope="col">Sent</th>
            <th scope="col">Stored</th>
          </tr>
        </thead>
        <tbody>
          <tr className="is-msg">
            <th scope="row">message</th>
            <td title={SENT_MESSAGE}>{SENT_MESSAGE}</td>
            {cell(stored?.message ?? "")}
          </tr>
          {SENT_KEYS.map((key, i) => (
            <tr key={key}>
              <th scope="row">{key}</th>
              <td title={String(SENT[key])}>{String(SENT[key])}</td>
              {/* Production stores the whole payload as one shape label */}
              {!data || fields ? cell(valueText(fields?.get(key))) : null}
              {data && !fields && i === 0 ? (
                <td className="is-stored" rowSpan={SENT_KEYS.length}>
                  {valueText(data)}
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
      {runs > 0 && !stored ? <DemoStatus tone="calm">Nothing recorded: Reset log turns the points back on</DemoStatus> : null}
    </DemoCard>
  );
}

// =============================================================================
// 04 · Slow commit and span
// =============================================================================

const SLOW_MS = 24;
const TAX_MS = 12;
const PLANS = [
  { name: "Team", price: 40 },
  { name: "Scale", price: 120 },
];

/** Keeps the main thread busy */
function burn(): void {
  const until = performance.now() + SLOW_MS;
  while (performance.now() < until);
}

const PricingTable = memo(function PricingTable({ run }: { readonly run: number }): React.ReactElement {
  // Once per run: Strict Mode renders twice in development. Per mount, as `run` starts over with the card.
  const burnedRun = useRef(0);
  /* eslint-disable react-hooks/refs -- the time has to go by while rendering, which is what the profiler times */
  if (run > 0 && burnedRun.current !== run) {
    burnedRun.current = run;
    burn();
  }
  /* eslint-enable react-hooks/refs */
  return (
    <div className="g-demo-widget">
      <code>{"<PricingTable />"}</code>
      {PLANS.map((p) => (
        <span key={p.name}>
          {p.name} {p.price + (run % 5)}
        </span>
      ))}
    </div>
  );
});

/** The recorded events as bars, on the time from the first one's start to the last one's end */
function barsOf(events: readonly DebugEvent[], traceId: string): readonly Bar[] {
  const spans = spanBars(events, traceId);
  const commit = events.filter(isRender).filter((e) => e.component === "PricingTable").at(-1);
  if (commit?.actualMs !== undefined) {
    spans.push({ name: "commit", from: commit.monoMs - commit.actualMs, took: commit.actualMs });
  }
  return spans.sort(inTimeOrder);
}

const IDLE_BARS: readonly string[] = IS_PROD ? ["recalculate", "tax-lookup"] : ["recalculate", "commit", "tax-lookup"];

export function SlowCard(): React.ReactElement {
  const [run, setRun] = useState(0);
  const [bars, setBars] = useState<readonly Bar[] | null>(null);
  const later = useTimers();

  const recalculate = (): void => {
    const before = dsy.getSnapshot().nextSeq - 1;
    const quote = checkout.quote.span("recalculate", { plan: "Team", seats: 5 });
    // Committed before the next line, so the span holds the slow commit
    flushSync(() => setRun(run + 1));
    const tax = quote.child("tax-lookup", { region: "EU" });
    later(() => {
      tax.end({ data: { rate: 0.2 } });
      quote.end({ data: { total: 240 } });
      setBars(barsOf(dsy.getSnapshot(before).events, quote.traceId));
    }, TAX_MS);
  };

  const { cardRef, runs, start } = useDemo("slow", recalculate);
  const t0 = bars?.[0]?.from ?? 0;
  const total = Math.max(1, ...(bars ?? []).map((b) => b.from + b.took - t0));
  const commit = bars?.find((b) => b.name === "commit");
  // One element per run: the card's own renders would log commits of 0 ms
  const table = useMemo(
    () => (
      <DebugsyProfiler id="PricingTable">
        <PricingTable run={run} />
      </DebugsyProfiler>
    ),
    [run],
  );
  return (
    <DemoCard
      id="slow"
      num="04"
      title="Slow commit and span"
      target={IS_PROD ? "Timeline" : "Renders · Timeline"}
      cardRef={cardRef}
      runs={runs}
      about={
        <>
          <code>{"<DebugsyProfiler>"}</code> times the commit, and nested spans time the work around it. In the stream,
          switch List to Timeline.
        </>
      }
      actions={
        <DemoButton id="slow-commit" primary onClick={() => start(recalculate)}>
          Simulate {SLOW_MS} ms slow commit
        </DemoButton>
      }
    >
      {table}
      <ul className="g-demo-bars">
        {IDLE_BARS.map((name) => {
          const bar = bars?.find((b) => b.name === name);
          return (
            <li key={name} className={name === "commit" ? "is-commit" : undefined}>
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
      <DemoStatus tone={commit ? "warn" : "calm"}>
        {bars === null
          ? "Not run yet"
          : commit
            ? `React took ${ms(commit.took)}${commit.took > 16 ? ": longer than one 16 ms frame" : ""}`
            : IS_PROD && bars.length > 0
              ? "The profiler folds to its children in production; spans still run"
              : "Nothing recorded: Reset log turns the points back on"}
      </DemoStatus>
    </DemoCard>
  );
}

// =============================================================================
// 05 · Error and breadcrumbs
// =============================================================================

const COMPONENT_STACK = "\n    at PaymentStep\n    at CheckoutCard\n    at DemoWorkbench";

export function ErrorCard(): React.ReactElement {
  const [failure, setFailure] = useState<ErrorEvent | "unrecorded" | null>(null);

  const fail = (): void => {
    const events = recordedBy(() => {
      checkout.cart.info("validated", { items: 3 });
      checkout.payment.warn("POST /api/charge -> 502", { status: 502 });
      // Caught here, as an error boundary would: an uncaught one would bring up Next's error overlay
      try {
        throw new Error("PaymentGatewayError: upstream 502 after 2 retries");
      } catch (error) {
        captureBoundaryError(error, { componentStack: COMPONENT_STACK });
      }
    });
    setFailure(events.filter(isError).at(-1) ?? "unrecorded");
  };

  const { cardRef, runs, start } = useDemo("error", fail);
  const event = failure === "unrecorded" ? null : failure;
  const crumbs = event?.breadcrumbs ?? [];
  const lastCrumb = crumbs.at(-1);
  return (
    <DemoCard
      id="error"
      num="05"
      title="Error and breadcrumbs"
      target="Errors"
      cardRef={cardRef}
      runs={runs}
      about={
        <>
          <code>captureBoundaryError</code> logs what an error boundary caught, with the component stack and your last
          clicks on this page.
        </>
      }
      actions={
        <>
          <DemoButton id="fail-payment-step" primary onClick={() => start(fail)}>
            Fail payment step
          </DemoButton>
          <DemoButton id="reset-card" disabled={failure === null} onClick={() => setFailure(null)}>
            Reset card
          </DemoButton>
        </>
      }
    >
      <div className={`g-demo-widget${failure ? " is-failed" : ""}`}>
        <code>{"<PaymentStep />"}</code>
        <span>{failure ? "Payment failed" : "Ready to pay"}</span>
        <span className="g-demo-num-out">
          breadcrumbs: <b>{crumbs.length}</b>
        </span>
      </div>
      <p className="g-demo-line">
        {lastCrumb ? (
          <>
            last: {lastCrumb.type} <code>{lastCrumb.target}</code>
          </>
        ) : (
          "No error captured"
        )}
      </p>
      <DemoStatus tone={failure ? "error" : "calm"}>
        {event
          ? `${event.message}${IS_PROD ? " (its text is hidden in production)" : ""}`
          : failure
            ? "Not recorded: Reset log turns the points back on"
            : "Not run yet"}
      </DemoStatus>
    </DemoCard>
  );
}

// =============================================================================
// 06 · Coding-agent view
// =============================================================================

interface Capture {
  /** The overview, as JSON */
  readonly overview: string;
  /** The text of the `.debugsy.json` file */
  readonly trace: string;
}

function captureOverview(): Capture {
  const { events } = dsy.getSnapshot();
  const trace = exportTrace();
  const levels: Record<string, number> = {};
  const renders = new Map<string, number>();
  for (const e of events) {
    levels[e.level] = (levels[e.level] ?? 0) + 1;
    if (!isRender(e)) continue;
    const known = renders.get(e.component) ?? 0;
    const commits = e.commits ?? 1;
    // A warning gives the count so far, and may be all there is: useRenderTracker logs nothing else
    renders.set(e.component, e.level === "warn" ? Math.max(known, commits) : known + commits);
  }
  const error = events.filter((e) => isError(e) || e.level === "error" || e.level === "critical").at(-1);
  const overview = {
    events: events.length,
    levels,
    topRenders: [...renders]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([component, commits]) => ({ component, commits })),
    latestError: error
      ? {
          point: error.point,
          message: error.message,
          breadcrumbs: isError(error) ? (error.breadcrumbs ?? []).map((b) => `${b.type} ${b.target}`) : [],
        }
      : null,
    traceBytes: new TextEncoder().encode(trace).length,
  };
  return { overview: JSON.stringify(overview, null, 2), trace };
}

type Copied = "overview" | "trace" | "refused";

const MARK = "before-promo";

/**
 * Mark, act, diff: a mark in the log, then a real checkout step (two lines and a store change), then what the log
 * gained since the mark as a brief. The step applies the promo or takes it off, so each run changes something.
 */
function markActDiff(): string {
  const { seq } = dsy.mark(MARK);
  const apply = promoStore.getState().coupon === null;
  checkout.cart.info(apply ? "promo applied" : "promo removed", { code: COUPON });
  promoStore.setCoupon(apply ? COUPON : null);
  checkout.quote.success("requoted", { total: promoStore.getState().total });
  return briefOf(diffSince(MARK, dsy.getSnapshot(seq).events));
}

export function AgentCard(): React.ReactElement {
  const [taken, setTaken] = useState<Capture | null>(null);
  const [copied, setCopied] = useState<Copied | null>(null);
  const [brief, setBrief] = useState<string | null>(null);
  /** Counts the briefs, so one with the same text as the last still fades in */
  const [briefRun, setBriefRun] = useState(0);

  useEffect(() => attachStore(zustandAdapter(promoStore, { name: "promo" })), []);

  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(null), 1500);
    return () => window.clearTimeout(t);
  }, [copied]);

  const capture = (): void => setTaken(captureOverview());
  const takeBrief = (): void => {
    setBrief(markActDiff());
    setBriefRun((n) => n + 1);
  };
  const copy = (what: "overview" | "trace"): void => {
    if (!taken) return;
    // No clipboard at all outside a secure page
    const writing = navigator.clipboard?.writeText(taken[what]) ?? Promise.reject(new Error("no clipboard"));
    writing.then(
      () => setCopied(what),
      () => setCopied("refused"),
    );
  };

  const { cardRef, runs, start } = useDemo("agent", capture);
  return (
    <DemoCard
      id="agent"
      num="06"
      title="Coding-agent view"
      target="Agent"
      cardRef={cardRef}
      runs={runs}
      about={
        <>
          The log summed up, much as a coding agent gets it from <code>@n-uf/debugsy-mcp</code> in development. Redacted
          like the panel. <code>dsy.mark</code> before an action gives a brief of only what it changed.
        </>
      }
      actions={
        <>
          <DemoButton id="capture-overview" primary onClick={() => start(capture)}>
            Capture live agent overview
          </DemoButton>
          <DemoButton id="copy-overview" disabled={!taken} onClick={() => copy("overview")}>
            <span className="g-demo-copy">{copied === "overview" ? "Copied" : "Copy overview"}</span>
          </DemoButton>
          <DemoButton id="copy-trace" disabled={!taken} onClick={() => copy("trace")}>
            <span className="g-demo-copy is-long">{copied === "trace" ? "Copied" : "Copy .debugsy.json"}</span>
          </DemoButton>
          <DemoButton id="mark-act-diff" onClick={() => start(takeBrief)}>
            Mark → Act → Diff
          </DemoButton>
        </>
      }
    >
      <pre className="g-code g-demo-json" tabIndex={0} role="region" aria-label="Agent overview">
        <code>{taken?.overview ?? "// Capture to read the log as it is now"}</code>
      </pre>
      <pre className="g-code g-demo-json g-demo-brief" tabIndex={0} role="region" aria-label="Agent brief since the mark">
        <code key={briefRun} className={brief ? "g-demo-in" : undefined}>
          {brief ?? "<!-- Mark → Act → Diff writes a Markdown brief here -->"}
        </code>
      </pre>
      <span className="g-demo-sr" role="status">
        {copied === "refused" ? "The browser didn't allow copying" : copied ? "Copied" : ""}
      </span>
    </DemoCard>
  );
}
