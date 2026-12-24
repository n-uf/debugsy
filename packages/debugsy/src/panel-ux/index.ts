/** How the panel behaves, whatever it looks like: for the panel's own chassis, not for apps. */
export {
  type CopyProgression,
  type CopyProgressionOptions,
  type CopyState,
  type LongPressHandlers,
  useCopyProgression,
  useLongPress,
} from "./copy-progression";
export {
  DEPTH_SETTINGS,
  type DepthSetting,
  formatEventForCopy,
  getDepthDescription,
  getDepthSegments,
  pruneDebugValue,
} from "./depth-prune";
export { type DiscoveredTags, type TagMode, useDiscoveredTags } from "./use-discovered-tags";
export { useClickOutside, useLogsSelection } from "./use-panel-ergonomics";
export { type NoticeOptions, type Readout, type ReadoutControls, type ReadoutTone, useReadout } from "./use-readout";
export { type ScrollFollowing, type ScrollFollowingOptions, useScrollFollowing } from "./use-scroll-following";
export { type ClearStep, type SmartClear, type SmartClearOptions, useSmartClear } from "./use-smart-clear";
