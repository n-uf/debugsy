/**
 * debugsy's own parts, by the contract an app's plugins have. What is here is in the page from the start; each `import`
 * is a chunk that is fetched when it is first shown.
 *
 * - `tray`: all of the panel that shows at once, and `log`: the full view, with its list of rows
 * - `inspector`: what a row opens to. It comes with the first row that is opened
 *
 * Hooks log nothing in a live site, components can't be looked into there, and agents have no way in: a production
 * bundle has neither `react-tools` nor `agent`.
 */
import { definePlugin as plugin } from "./registry";
import type { DebugsyPanelPlugin } from "./types";

const DEV_ONLY: readonly DebugsyPanelPlugin[] =
  process.env.NODE_ENV === "production"
    ? []
    : [plugin({ id: "react-tools" }, () => import("./plugins/react-tools")), plugin({ id: "agent" }, () => import("./plugins/agent"))];

const tab = (id: string, label: string, order: number): { readonly id: string; readonly label: string; readonly order: number } => ({ id, label, order });

export const BUILT_INS: readonly DebugsyPanelPlugin[] = [
  plugin({ id: "tray" }, () => import("./plugins/tray")),
  plugin({ id: "log" }, () => import("./plugins/log-view")),
  plugin({ id: "inspector" }, () => import("./plugins/inspector")),
  plugin(
    { id: "groups", tabs: [tab("renders", "Renders", 10), tab("errors", "Errors", 20), tab("fanout", "Fan-out", 30), tab("health", "Health", 40)] },
    () => import("./plugins/groups"),
  ),
  plugin({ id: "diff-budgets", tabs: [tab("diff", "Diff", 50), tab("budgets", "Budgets", 60)] }, () => import("./plugins/diff-budgets")),
  plugin({ id: "replay" }, () => import("./plugins/replay")),
  plugin({ id: "settings-help" }, () => import("./plugins/settings-help")),
  plugin({ id: "palette" }, () => import("./plugins/palette")),
  ...DEV_ONLY,
];
