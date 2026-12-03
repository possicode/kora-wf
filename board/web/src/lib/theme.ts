/**
 * 主题运行时：data-theme 样式变量 + localStorage 持久化 + 系统偏好跟随。
 * 与参考项目（task-flow-web）同一套机制，board 未引入 store，订阅改用原生事件。
 */

export const THEME_LIST = ["light", "dark"] as const;
export type Theme = (typeof THEME_LIST)[number];

export const DEFAULT_THEME: Theme = "light";
export const THEME_KEY = "kora-wf-board-theme";

/** 主题变化时派发的事件名，useTheme 据此同步各组件。 */
export const THEME_EVENT = "kora-wf-board-theme-change";

/** 应用主题副作用：切换前禁用全局过渡，避免旧主题颜色渐变残影（同帧设置，下一帧恢复）。 */
export function applyTheme(theme: Theme): void {
	const root = document.documentElement;
	if (root.dataset.theme !== theme) {
		root.classList.add("theme-switching");
		requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("theme-switching")));
	}
	root.dataset.theme = theme;
}

/** 解析当前生效主题：用户设置优先，否则跟随系统偏好。 */
export function resolveTheme(): Theme {
	const stored = localStorage.getItem(THEME_KEY);
	if (stored === "light" || stored === "dark") return stored;
	return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : DEFAULT_THEME;
}

/** 用户手动设置主题：持久化并广播。 */
export function setTheme(theme: Theme): void {
	localStorage.setItem(THEME_KEY, theme);
	applyTheme(theme);
	window.dispatchEvent(new Event(THEME_EVENT));
}
