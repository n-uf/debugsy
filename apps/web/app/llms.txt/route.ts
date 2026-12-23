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
    "- Setup: render `<DebugsyPanel />` from `@n-uf/debugsy/panel` once, in a Server or a client component. Alt+Shift+D opens it. No CSS import, no Tailwind, no bundler config, no dependencies. The panel and the hooks need React 19 and react-dom 19 (optional peer dependencies); the core needs neither. Works in the Next.js App Router and Vite.",
    "- Logging, from `@n-uf/debugsy`: `defineModule()` (debug points, with a typed handle for each), `dsy` (`log`, `mark`, `enable`, `getSnapshot`), `createDebugsy()` (a separate log, for a test), `addCollector()`, `exportTrace()`, and `exposeConsole()`, which puts `window.debugsy` in the console.",
    "- React, from `@n-uf/debugsy/react`: `useWhyRendered()` (which values changed between commits, and whether a changed value equals the old one), `useRenderTracker()` (render and mount count warnings), `<DebugsyProfiler>`, `createReactErrorHandlers()`, `inspectFiberComponent()`.",
    "- Points you define start switched off, and so does `perf:renders`, which `useWhyRendered()` and `useRenderTracker()` log to. Turn one on by its light in the panel, by `?debug=perf:renders` in the address (development and test), or by `dsy.enable(\"perf:renders\")`.",
    "- It warns; it doesn't stop render loops. It sends no telemetry.",
    "- Production: a plain import is enough. `<DebugsyPanel />`, the hooks and `enableAgent()` do nothing in a production build, and bundlers drop their code; the core stays, about 5 KB gzipped, unless a plugin (`@n-uf/debugsy/vite`, `/next` or `/webpack`) has `prodMode: \"strip\"`. `@n-uf/debugsy/panel/live` is the panel in every build.",
    "- Privacy: what looks like a secret, by its key or its pattern, is redacted in every environment. Values show in development and test only. With any other `NODE_ENV`, or none, every logged value becomes a type label such as `‹string(12)›`; message text stays readable.",
    "- Coding agents: `enableAgent()` from `@n-uf/debugsy/agent` lets an agent on the same machine read the log, in development and test only. `@n-uf/debugsy-mcp` is the MCP server, command line and Playwright fixture for it: `claude mcp add debugsy -- npx -y @n-uf/debugsy-mcp`. Reading is the default; `mode: \"control\"` also lets the agent change what is logged, never the app. The page shows a KILL button while an agent may look.",
    '- In 26.12.x and older the panel was `<DebugsyLook />`, the hook `useWhyDidYouUpdate`, and the logging entry `@n-uf/debugsy/core`. v2 has none of them; see the migration notes: https://github.com/n-uf/debugsy#migrating-from-v1',
    `- Licence: ${LICENSE_NAME}, source-available. Source: ${REPO_URL}`,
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
