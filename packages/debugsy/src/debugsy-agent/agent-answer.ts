/** What the agent tools answer, and how an answer is kept short */

/**
 * The longest answer, in characters. Counted as JSON indented by 2, which is how Chrome DevTools MCP prints a tool's
 * result to the agent.
 */
export const MAX_ANSWER_CHARS = 50_000;

/** A tool's answer. `error` is a bad input, `message` says why there is nothing to return. */
export type AgentAnswer = Record<string, unknown> & {
  error?: string;
  message?: string;
  /** What an agent has to know to read the answer right: what is missing from it, and why */
  notes?: string[];
};

/** A bad input: the tool returns its message */
export class BadInput extends Error {}

export function withNotes(answer: AgentAnswer, notes: string[]): AgentAnswer {
  return notes.length > 0 ? { ...answer, notes } : answer;
}

/**
 * The answer with as many of `found` (newest first) as `limit` and the length allow. Whole items go, the oldest
 * first, and a note says how many.
 */
export function answerWithin<T>(options: {
  found: readonly T[];
  limit: number;
  /** "record" or "entry", with its plural */
  words: [one: string, many: string];
  item: (found: T) => unknown;
  answer: (items: unknown[], notes: string[]) => AgentAnswer;
}): AgentAnswer {
  const { found, limit, words, item, answer } = options;
  const build = (items: unknown[]): AgentAnswer => {
    const older = found.length - items.length;
    if (older === 0) return answer(items, []);
    const why =
      items.length < limit
        ? `an answer holds at most ${MAX_ANSWER_CHARS.toLocaleString("en-US")} characters`
        : `the limit was ${limit}`;
    return answer(items, [`${older} older ${words[older === 1 ? 0 : 1]} not shown: ${why}.`]);
  };
  // Each item is measured once, where it will stand, and nothing more is read once the items alone are too long
  const items: unknown[] = [];
  let chars = printedChars(answer([], []));
  for (const one of found.slice(0, limit)) {
    const next = item(one);
    // What one more item adds to a list that is nested as deep as an answer's
    chars += printedChars([[0, next]]) - printedChars([[0]]);
    if (chars > MAX_ANSWER_CHARS) break;
    items.push(next);
  }
  // The notice on what isn't shown may still push the last ones out
  let answered = build(items);
  while (items.length > 0 && printedChars(answered) > MAX_ANSWER_CHARS) {
    items.pop();
    answered = build(items);
  }
  return answered;
}

/** A length as Chrome DevTools MCP prints it */
function printedChars(value: unknown): number {
  return JSON.stringify(value, null, 2).length;
}
