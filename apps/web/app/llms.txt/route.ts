import { entriesOf, liveSections } from "../_content/content";
import { HOME_DESCRIPTION, HOME_TITLE } from "../home-meta";
import { absoluteUrl, LIB_VERSION, LICENSE_NAME, REPO_URL, SITE_URL } from "../site";

export const dynamic = "force-static";

/** /llms.txt (llmstxt.org): what debugsy is and every page, made from the same data as the pages. */
export function GET(): Response {
  const lines: string[] = [
    "# debugsy",
    "",
    "> debugsy is an in-process React debugging panel by n-uf: a React component you mount inside your own app. It shows one ordered log of your structured debug messages, the changed values you track between renders and render-count warnings.",
    "",
    `- Package: \`@n-uf/debugsy\` ${LIB_VERSION} on npm, public: \`npm i @n-uf/debugsy\` (no token, no \`.npmrc\`).`,
    '- Setup: mount `<DebugsyLook />` from a client component (the package is marked "use client"). No CSS import, no Tailwind, no bundler config. Needs React 19 and react-dom 19 (peer dependencies). Works in the Next.js App Router and Vite.',
    "- Main API: `<DebugsyLook />` (the panel, with a Find field and a level filter for the log), `useDebugsy()` / `dsy` (logging), `window.debugsy` (the console command: on in development, off in production builds unless `exposeConsole(true)`), `registerModule()` (debug points), `useWhyDidYouUpdate()` (which values changed between renders, and whether a changed value equals the old one), `useRenderTracker()` (render and mount count warnings).",
    '- `useWhyDidYouUpdate()` and `useRenderTracker()` log nothing until the dependencies debug point is on: the panel\'s Deps toggle, or `window.debugsy.enable("dependencies")` in the console.',
    "- It warns; it doesn't stop render loops. It makes no network requests. It doesn't remove itself from production builds, and a static import leaves the panel in the build even behind a check: load it with a dynamic `import()` behind a development check (`import.meta.env.DEV` in Vite, `process.env.NODE_ENV === \"development\"` with `await import()` in a Next.js Server Component). `useWhyDidYouUpdate()`, `useRenderTracker()` and `dsy` ship too; import them from `@n-uf/debugsy/core`, because the root entry includes the panel.",
    `- Licence: ${LICENSE_NAME}. Source: ${REPO_URL}`,
    "",
    "## Pages",
    "",
    `- [${HOME_TITLE}](${SITE_URL}): ${HOME_DESCRIPTION}`,
  ];
  for (const s of liveSections()) {
    lines.push(`- [${s.title}](${absoluteUrl(s.path)}): ${s.description}`);
  }
  for (const s of liveSections()) {
    lines.push("", `## ${s.section === "blog" ? "Articles" : "Use cases"}`, "");
    for (const e of entriesOf(s.section)) {
      lines.push(`- [${e.h1}](${absoluteUrl(e.path)}): ${e.description}`);
    }
  }
  return new Response(`${lines.join("\n")}\n`, {
    headers: { "content-type": "text/plain; charset=utf-8" },
  });
}
