/**
 * Layer A: secrets, redacted in every environment. A value goes when its key names a secret, and every string is
 * scrubbed of what looks like one, whatever its key. `redactAllowKeys` lifts the first, never the second.
 */
import type { DebugsyConfig } from "./types";

const REDACTED = "[REDACTED]";

/**
 * Secrets that are recognisable by themselves: JWTs (cut ones too), authorization headers ("Bearer token" as plain
 * words is too short), API keys by prefix, and private keys. `sk-` also ends ordinary words ("task-list"), and
 * there it takes a digit to count.
 */
const TOKENS =
  /eyJ[\w-]{8,}(\.[\w-]*)*|b(earer|asic)\s+[\w.~+/=-]{8,}|([prs]k_(live|test)_|gh[oprsu]_|github_pat_|AKIA|AIza|xox[a-z]-|sk-(?=[\w-]*\d)|(?<![a-z\d])sk-)[\w-]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY[^]*?(KEY-----|$)/gi;

/** The short names count at the start of a word only: `className` holds `ssn` */
const SECRET_KEY =
  /pass_?w(or)?d|secret|token|(api|access|private)[-_. ]?key|credential|(?<![a-z])(jwt|cvv|ssn|pwd)|authorization|cookie|session|bearer/i;

/**
 * Secrets that only their label gives away: whole `Cookie:` and `Authorization:` lines, which hold several values;
 * then `password=…`, `"apiKey": "…"` and `?sig=…`
 */
const LABELLED =
  /((?:cookie|authorization)["'\\]*\s*[:=]\s*)[^\r\n]+|((?:pass_?w(?:or)?d|secret|token|(?:api|access|private)[-_. ]?key|credential|(?<![a-z])(?:jwt|cvv|ssn|pwd)|session[-_]?id|[?&#;](?:[\w.%-]*[_.-])?(?:key|sig|code|auth|session))[\w-]{0,20}["'\\]*\s*[:=]\s*\\*)(?:(["'])(?:\\[^]|(?!\3)[^\\])*|[^\s"'&#,;}<>]+)/gi;

/** Scrubs one string. An `id` (a point's name) has no labelled values: `auth:token:refresh` is no secret. */
export function redactText(text: string, { redactPatterns = [] }: DebugsyConfig, id?: boolean): string {
  let out = text.replace(TOKENS, REDACTED);
  if (!id) out = out.replace(LABELLED, `$1$2${REDACTED}`);
  // Every match goes, whatever flags the pattern came with
  for (const p of redactPatterns) out = out.replace(new RegExp(p, `${p.flags.replace(/[gy]/g, "")}g`), REDACTED);
  return out;
}

const flat = (key: string): string => key.toLowerCase().replace(/[\s_.:-]/g, "");

export function isSecretKey(key: string, { redactKeys, redactAllowKeys }: DebugsyConfig): boolean {
  const listed = (names?: readonly string[]): boolean | undefined => names?.some((name) => flat(name) === flat(key));
  // With camelCase taken apart: `userSsn` is `user_Ssn`
  return !listed(redactAllowKeys) && (listed(redactKeys) || SECRET_KEY.test(key.replace(/[a-z\d](?=[A-Z])/g, "$&_")));
}
