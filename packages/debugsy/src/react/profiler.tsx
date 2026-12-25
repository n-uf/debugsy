import { Profiler, type ProfilerOnRenderCallback, type ReactElement, type ReactNode } from "react";
import { emit, isEnabled } from "../kernel/store";
import { markInternal } from "./fiber";
import { reactStore } from "./state";

export interface DebugsyProfilerProps {
  readonly id: string;
  readonly children?: ReactNode;
}

const PROFILER = "perf:profiler";

const onRender: ProfilerOnRenderCallback = (id, phase, actualMs, baseMs) => {
  const s = reactStore();
  if (!isEnabled(s, PROFILER)) return;
  const message = `${id} ${phase}: ${actualMs.toFixed(1)} ms`;
  emit(s, { kind: "render", point: PROFILER, level: "debug", message, component: id, phase, actualMs, baseMs });
};

/** Marked, so that inspecting what's right inside it finds the app's component */
const MeasuredProfiler = /* @__PURE__ */ markInternal(function MeasuredProfiler({ id, children }: DebugsyProfilerProps): ReactElement {
  return (
    <Profiler id={id} onRender={onRender}>
      {children}
    </Profiler>
  );
});

function PlainChildren({ children }: DebugsyProfilerProps): ReactElement {
  return <>{children}</>;
}

/** Logs how long React took to render what's inside, in `perf:profiler`. In production it is its children. */
export const DebugsyProfiler: (props: DebugsyProfilerProps) => ReactElement =
  process.env.NODE_ENV === "production" ? PlainChildren : MeasuredProfiler;
