/**
 * Layer A: secrets, redacted in every environment. A value goes when its key names a secret, and every string is
 * scrubbed of what looks like one, whatever its key. `redactAllowKeys` lifts the first, never the second, and nothing
 * lifts what an extension has added with `addRedactor`.
 */
import type { CustomRedactor, DebugValue, StoreConfig } from "./types";

const REDACTED = "[REDACTED]";

/**
 * Secrets that are recognisable by themselves: JWTs (cut ones too), authorization headers ("Bearer token" as plain
 * words is too short), API keys by prefix, and private keys. `sk-` also ends ordinary words ("task-list"), and
 * there it takes a digit to count.
 */
const TOKENS =
  /eyJ[\w-]{8,}(\.[\w-]*)*|b(earer|asic)\s+[\w.~+/=-]{8,}|([prs]k_(live|test)_|gh[oprsu]_|github_pat_|AKIA|AIza|xox[a-z]-|sk-(?=[\w-]*\d)|(?<![a-z\d])sk-)[\w-]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY[^]*?(KEY-----|$)/gi;

/**
 * The short names count at the start of a word only: `className` holds `ssn`. Spelled as in `LABELLED`, to the letter:
 * a repeated run costs a compressed bundle next to nothing.
 */
const SECRET_KEY =
  /pass_?w(?:or)?d|secret|token|(?:api|access|private)[-_. ]?key|credential|(?<![a-z])(?:jwt|cvv|ssn|pwd)|session|cookie|authorization|bearer/i;

/**
 * Secrets that only their label gives away: whole `Cookie:` and `Authorization:` lines, which hold several values;
 * then `password=…`, `"apiKey": "…"` and `?sig=…`
 */
const LABELLED =
  /((?:cookie|authorization)["'\\]*\s*[:=]\s*)[^\r\n]+|((?:pass_?w(?:or)?d|secret|token|(?:api|access|private)[-_. ]?key|credential|(?<![a-z])(?:jwt|cvv|ssn|pwd)|session[-_]?id|[?&#;](?:[\w.%-]*[_.-])?(?:key|sig|code|auth|session))[\w-]{0,20}["'\\]*\s*[:=]\s*\\*)(?:(["'])(?:\\[^]|(?!\3)[^\\])*|[^\s"'&#,;}<>]+)/gi;

/** One field of every redactor that extensions have added, in one list */
const added = <K extends "keys" | "patterns">(config: StoreConfig, field: K): NonNullable<CustomRedactor[K]>[number][] =>
  [...(config.customRedactors?.values() ?? [])].flatMap((redactor) => (redactor[field] ?? []) as never[]);

/** Scrubs one string. An `id` (a point's name) has no labelled values: `auth:token:refresh` is no secret. */
export function redactText(text: string, config: StoreConfig, id?: boolean): string {
  let out = text.replace(TOKENS, REDACTED);
  if (!id) out = out.replace(LABELLED, `$1$2${REDACTED}`);
  // Every match goes, whatever flags the pattern came with
  for (const p of [...(config.redactPatterns ?? []), ...added(config, "patterns")]) {
    out = out.replace(new RegExp(p, `${p.flags.replace(/[gy]/g, "")}g`), REDACTED);
  }
  return out;
}

const flat = (key: string): string => key.toLowerCase().replace(/[\s_.:-]/g, "");

export function isSecretKey(key: string, config: StoreConfig): boolean {
  const listed = (names?: readonly string[]): boolean | undefined => names?.some((name) => flat(name) === flat(key));
  return (
    listed(added(config, "keys")) ||
    // With camelCase taken apart: `userSsn` is `user_Ssn`
    (!listed(config.redactAllowKeys) &&
      (listed(config.redactKeys) || SECRET_KEY.test(key.replace(/[a-z\d](?=[A-Z])/g, "$&_"))))
  );
}

/** What an extension's `transform` says of a value: development and test only, where values show */
export function transformed(key: string | undefined, value: unknown, config: StoreConfig): DebugValue | undefined {
  for (const redactor of config.customRedactors?.values() ?? []) {
    try {
      const verdict = redactor.transform?.(key, value);
      if (verdict?.redacted === true) return { $t: "redacted", reason: typeof verdict.reason === "string" ? verdict.reason : "custom" };
    } catch {
      return { $t: "redacted", reason: "error" };
    }
  }
  return undefined;
}
