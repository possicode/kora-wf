import { useEffect, useSyncExternalStore } from "react";
import { THEME_EVENT, THEME_KEY, type Theme } from "@src/configs";
import { applyTheme, resolveTheme, setTheme } from "@src/utils";

/**
 * 主题 Hook：useSyncExternalStore 订阅主题事件，组件间自动同步；
 * 挂载时兜底应用当前主题（index.html 防闪烁脚本已设置过，此处幂等），
 * 并监听系统主题变化（用户未手动设置时跟随）。
 */
export function useTheme(): [Theme, (theme: Theme) => void] {
	const theme = useSyncExternalStore(
		(callback) => {
			window.addEventListener(THEME_EVENT, callback);
			return () => window.removeEventListener(THEME_EVENT, callback);
		},
		resolveTheme,
	);

	useEffect(() => {
		applyTheme(theme);
		const media = window.matchMedia("(prefers-color-scheme: dark)");
		const onChange = (event: MediaQueryListEvent) => {
			// 仅在用户未手动设置主题时跟随系统
			if (!localStorage.getItem(THEME_KEY)) {
				setTheme(event.matches ? "dark" : "light");
			}
		};
		media.addEventListener("change", onChange);
		return () => media.removeEventListener("change", onChange);
	}, [theme]);

	return [theme, setTheme];
}
