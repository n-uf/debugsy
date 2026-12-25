// The core lives in src/kernel (L0) and src/core-ext (L1). This path stays for the layers above until they move over.
export { currentStore, getOrCreateStore, saveSettings } from "../kernel/page";
export * from "../kernel/store";
export { configure } from "../core-ext/configure";
