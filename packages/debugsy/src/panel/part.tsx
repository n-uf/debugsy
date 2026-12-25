/** Shows a plugin's view, or what draws a row. One that can't be fetched, or fails, takes only its own place. */
import { Component, createElement, type FC, lazy, type ReactElement, type ReactNode, Suspense, useMemo, useReducer } from "react";
import { Word } from "../ui-react/shell";
import { useModel, useView } from "./hooks";
import type { LoadedPanelPlugin } from "./types";
import { usePluginContext } from "./use-log";

interface BoundaryProps {
  readonly name: string;
  readonly children: ReactNode;
  onRetry(): void;
}

class PartBoundary extends Component<BoundaryProps, { readonly failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError = (): { failed: boolean } => ({ failed: true });
  override render(): ReactNode {
    const { name, children, onRetry } = this.props;
    if (!this.state.failed) return children;
    return (
      <span className="dbg-failed dbg-words" role="alert">
        {name} failed
        <Word tone="caution" aria-label={`Retry ${name}`} onClick={onRetry}>
          Retry
        </Word>
      </span>
    );
  }
}

/** The same around a component of a plugin's that is here already. Retry renders it anew. */
export function Guarded({ name, children }: Omit<BoundaryProps, "onRetry">): ReactElement {
  const [attempt, retry] = useReducer((n: number) => n + 1, 0);
  return (
    <PartBoundary key={attempt} name={name} onRetry={retry}>
      {children}
    </PartBoundary>
  );
}

/** A plugin's own code, asked at every change of the log: what it throws costs its answer and no more */
export function safely<T>(run: () => T): T | null {
  try {
    return run();
  } catch {
    return null;
  }
}

const Nothing: FC = () => null;

interface PartProps {
  /** The plugin's `id` */
  readonly of: string;
  /** Which of its views, or of its row renderers */
  readonly view: string;
  readonly kind?: "views" | "rowRenderers";
  /** Default the plugin's context, which every view gets */
  readonly props?: object;
}

/** Fetched when it first shows. Its stylesheet is in force by then: nothing is ever seen without its looks. */
export function Part({ of, view, kind = "views", props }: PartProps): ReactElement {
  const model = useModel();
  const ctx = usePluginContext();
  const { plugins, stale } = useView();
  const isThere = plugins.some(({ id }) => id === of);
  const turn = stale[of];
  const [attempt, retry] = useReducer((n: number) => n + 1, 0);
  const View = useMemo(() => {
    const pick = (plugin: LoadedPanelPlugin): FC<object> => (plugin[kind]?.[view] as FC<object> | undefined) ?? Nothing;
    const loaded = model.get().loaded[of];
    if (loaded || !isThere) return loaded ? pick(loaded) : Nothing;
    return lazy(async () => ({ default: pick(await model.load(of)) }));
    // Another attempt is another component, and so is another plugin in its place: React keeps what a lazy one came to
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, of, view, kind, isThere, attempt, turn]);
  return (
    <PartBoundary key={`${of}/${view}/${attempt}/${turn}`} name={view} onRetry={retry}>
      <Suspense>{createElement(View, props ?? { ctx })}</Suspense>
    </PartBoundary>
  );
}
