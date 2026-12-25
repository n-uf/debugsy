/** What the three bundler entries share. Build-time only: nothing here imports debugsy or a bundler. */

export interface DebugsyDevBridge {
  /** Where the page finds the local agent broker */
  readonly url?: string;
  /** What the page proves itself with; never part of an address */
  readonly nonce?: string;
}

export interface DebugsyBundlerOptions {
  /**
   * `strip`: a production build gets `@n-uf/debugsy/noop/*` in debugsy's place. `keep` (default): it gets debugsy's
   * production mode, without the panel and the agent tools and with every value hidden.
   */
  readonly prodMode?: "strip" | "keep";
  /** Handed to the page as `__DEBUGSY_DEV_BRIDGE__`, in development only */
  readonly devBridge?: DebugsyDevBridge;
}

const PACKAGE = "@n-uf/debugsy";

/** Every entry an app may import at runtime, with its stand-in */
export const STRIPPED: readonly (readonly [from: string, to: string])[] = [
  [PACKAGE, `${PACKAGE}/noop`],
  ...["core", "react", "inspect", "panel", "bridge", "agent", "collectors", "ui"].map(
    (name) => [`${PACKAGE}/${name}`, `${PACKAGE}/noop/${name}`] as const,
  ),
  // `ui` has every name of `ui/dom`, and one stand-in is enough for both
  [`${PACKAGE}/ui/dom`, `${PACKAGE}/noop/ui`],
];

export const BRIDGE_NAME = "__DEBUGSY_DEV_BRIDGE__";

/** The bridge as a replacement for its name in the page's code */
export const bridgeDefine = ({ devBridge }: DebugsyBundlerOptions): Record<string, string> =>
  devBridge ? { [BRIDGE_NAME]: JSON.stringify({ url: devBridge.url, nonce: devBridge.nonce }) } : {};

export const isProduction = (mode: string | undefined): boolean => mode === "production";
