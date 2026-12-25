import { startSpan } from "../kernel/api";
import { currentStore } from "../kernel/page";
import type { PointId } from "../kernel/types";

export interface WrapFetchOptions {
  /** Default `system:network` */
  readonly point?: PointId;
}

function describeRequest(input: unknown, init: RequestInit | undefined): { method: string; url: string } {
  const request = input instanceof Object && "url" in input ? (input as Request) : undefined;
  return { method: (init?.method ?? request?.method ?? "GET").toUpperCase(), url: request?.url ?? String(input) };
}

/**
 * A `fetch` that logs each call as a span: method, address, status and time, never a header or body. The global
 * `fetch` stays as it is; use the function this returns where you want calls logged.
 */
export function wrapFetch<T extends typeof fetch>(fetchFn: T, { point = "system:network" }: WrapFetchOptions = {}): T {
  const wrapped = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const { method, url } = describeRequest(input, init);
    const span = startSpan(currentStore, point, `fetch ${method}`, [{ url }]);
    try {
      const response = await fetchFn(input, init);
      span.end({ status: response.ok ? "ok" : "error", data: { status: response.status } });
      return response;
    } catch (error) {
      span.end({ status: "error", data: error });
      throw error;
    }
  };
  return wrapped as T;
}
