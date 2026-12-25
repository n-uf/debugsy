/**
 * What `@n-uf/debugsy/panel` is to a Server Component. In production it renders nothing and names no client module,
 * so the browser is sent none of the panel; in development it loads the client one.
 */
import type { FC } from "react";
import type { DebugsyPanelPlugin, DebugsyPanelPluginMeta, DebugsyPanelProps, LoadedPanelPlugin } from "./src/panel/types";

export type {
  DebugsyDock,
  DebugsyExtraAction,
  DebugsyModuleNavStyle,
  DebugsyPanelEdge,
  DebugsyPanelMode,
  DebugsyPanelPlugin,
  DebugsyPanelPluginMeta,
  DebugsyPanelProps,
  DebugsyTheme,
  LoadedPanelPlugin,
  PanelCommand,
  PanelCopyFormatter,
  PanelPluginContext,
  PanelTabSpec,
  PanelTrayAction,
  ShortcutSpec,
} from "./src/panel/types";

/**
 * The development half is written out inside the branch. As a constant of its own webpack would still follow its
 * `import("./panel")` in a production build, and send the browser the panel after all.
 */
export const DebugsyPanel: FC<DebugsyPanelProps> =
  process.env.NODE_ENV === "production"
    ? () => null
    : async (props: DebugsyPanelProps) => {
        const [{ createElement }, client] = await Promise.all([import("react"), import("./panel")]);
        return createElement(client.DebugsyPanel, props);
      };

/** There is no page to mount in on a server */
export const mountDebugsyPanel = (_props?: DebugsyPanelProps): (() => void) => () => {};

/** A plugin is functions, which can't be sent to the browser: make and register it in a client module */
export const lazyPanelPlugin = (meta: DebugsyPanelPluginMeta, load: () => Promise<LoadedPanelPlugin>): DebugsyPanelPlugin => ({ ...meta, load });
export const registerPanelPlugin = (_plugin: DebugsyPanelPlugin): (() => void) => () => {};
