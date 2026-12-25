/** The pages that have proved themselves, and the questions on their way to them. */
import { ERRORS, failure, isRecord, MAX_BYTES, type Reply, type TabInfo } from "../protocol";

/** A way to one page: a WebSocket, or the event stream of a development route */
export interface Line {
  send(text: string): void;
  close(refused: boolean): void;
}

interface Tab extends TabInfo {
  readonly line: Line;
  usedAt: number;
}

const clip = (value: unknown, max: number): string => (typeof value === "string" ? value.slice(0, max) : "");

/** Only the fields that are known, in the types they must have: a page may send anything */
function infoOf(frame: Record<string, unknown>): Omit<TabInfo, "tabId" | "bootEpoch"> {
  return {
    url: clip(frame.url, 500),
    title: clip(frame.title, 200),
    focused: frame.focused === true,
    errorCount: Number.isInteger(frame.errorCount) ? (frame.errorCount as number) : 0,
    permission: frame.permission === "control" ? "control" : "read",
  };
}

export class Tabs {
  #tabs = new Map<Line, Tab>();
  #waiting = new Map<number, { line: Line; settle: (reply: Reply) => void }>();
  #nextId = 1;
  /** Grows with each use, which a clock doesn't within a millisecond */
  #uses = 0;

  /** False when the page didn't say which one it is */
  add(line: Line, hello: Record<string, unknown>): boolean {
    const [tabId, bootEpoch] = [clip(hello.tabId, 64), clip(hello.bootEpoch, 64)];
    if (!tabId || !bootEpoch) return false;
    this.#tabs.set(line, { ...infoOf(hello), tabId, bootEpoch, line, usedAt: ++this.#uses });
    return true;
  }

  remove(line: Line): void {
    this.#tabs.delete(line);
    for (const { line: asked, settle } of [...this.#waiting.values()]) {
      if (asked === line) settle(failure(ERRORS.noTab, "The tab went away before it answered: closed, reloaded or cut off by its user"));
    }
  }

  receive(line: Line, frame: Record<string, unknown>): void {
    const tab = this.#tabs.get(line);
    if (!tab) return;
    if (frame.type === "state") {
      const info = infoOf(frame);
      if (info.focused && !tab.focused) tab.usedAt = ++this.#uses;
      Object.assign(tab, info);
      return;
    }
    const waiting = this.#waiting.get(frame.id as number);
    // One page can't answer for another
    if (waiting?.line !== line) return;
    const { result } = frame;
    if (isRecord(result) && isRecord(result.error) && typeof result.error.code === "number") {
      waiting.settle(failure(result.error.code, clip(result.error.message, 1000)));
    } else if (Buffer.byteLength(JSON.stringify(result ?? null)) > MAX_BYTES) {
      waiting.settle(failure(ERRORS.internal, "The page's answer was too long"));
    } else waiting.settle({ result: result ?? null });
  }

  /** The one in use last comes first */
  list(): TabInfo[] {
    return this.#inOrder().map(({ line: _line, usedAt: _usedAt, ...info }) => info);
  }

  #inOrder(): Tab[] {
    return [...this.#tabs.values()].sort((a, b) => Number(b.focused) - Number(a.focused) || b.usedAt - a.usedAt);
  }

  /** `which` is a tabId or, where a duplicated tab has the same one, a bootEpoch */
  ask(which: string | undefined, method: string, params: Record<string, unknown>, timeoutMs: number): Promise<Reply> {
    const tab = this.#inOrder().find(({ tabId, bootEpoch }) => which === undefined || which === tabId || which === bootEpoch);
    if (!tab) {
      const message = which === undefined ? "No tab is connected. debugsy_tabs says how to connect one" : "No such tab. debugsy_tabs lists them";
      return Promise.resolve(failure(ERRORS.noTab, message));
    }
    const id = this.#nextId++;
    return new Promise((resolve) => {
      const settle = (reply: Reply): void => {
        clearTimeout(timer);
        this.#waiting.delete(id);
        resolve(reply);
      };
      const timer = setTimeout(() => settle(failure(ERRORS.timeout, "The tab didn't answer in time; it may be asleep")), timeoutMs);
      this.#waiting.set(id, { line: tab.line, settle });
      tab.line.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }));
    });
  }
}
