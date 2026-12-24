/** The find controls beside the field write into the field: the query's text says all that it filters. */

/** The level words: what each puts into the query */
export const LEVEL_TERMS = [
  ["", "All"],
  ["level:warn,error,critical", "Warnings"],
  ["level:error,critical", "Errors"],
] as const;

const LEVEL = /(?:^|\s)level:\S*/g;

/** The query's own level term, whatever it is; empty when it has none */
export const levelTermOf = (query: string): string => query.match(LEVEL)?.join("").trim() ?? "";

export const withLevelTerm = (query: string, term: string): string => `${query.replace(LEVEL, "").trim()} ${term}`.trim();

/** What is looked for as plain text, without fields, patterns and what is ruled out */
export const freeTextOf = (query: string): string =>
  query
    .replace(/(?:^|\s)(?:-\S+|\w+:\S*|\/\S*)/g, " ")
    .replaceAll('"', "")
    .replace(/\s+/g, " ")
    .trim();
