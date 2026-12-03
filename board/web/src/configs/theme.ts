/** 主题常量：列表、默认值、持久化键与跨组件同步事件。 */

export const THEME_LIST = ["light", "dark"] as const;
export type Theme = (typeof THEME_LIST)[number];

export const DEFAULT_THEME: Theme = "light";
export const THEME_KEY = "kora-wf-board-theme";

/** 主题变化时派发的事件名，useTheme 据此同步各组件。 */
export const THEME_EVENT = "kora-wf-board-theme-change";
