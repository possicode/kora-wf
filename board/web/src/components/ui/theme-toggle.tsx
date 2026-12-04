import type { ReactElement } from "react";
import { useTheme } from "@src/hooks";
import { KoraMoonIcon, KoraSunIcon } from "@src/icons";

/** 主题切换按钮：亮/暗双主题切换，并挂载主题副作用（初始应用 + 系统跟随）。 */
export function ThemeToggle(): ReactElement {
	const [theme, setTheme] = useTheme();
	const isDark = theme === "dark";

	return (
		<button
			type="button"
			onClick={() => setTheme(isDark ? "light" : "dark")}
			title={isDark ? "切换到亮色" : "切换到暗色"}
			aria-label={isDark ? "切换到亮色主题" : "切换到暗色主题"}
			className="inline-flex size-9 items-center justify-center rounded-lg text-c08 transition-colors duration-200 hover:bg-c12 hover:text-c07 focus-visible:ring-2 focus-visible:ring-c01/50 focus-visible:outline-none"
		>
			{isDark ? <KoraSunIcon className="size-[18px]" /> : <KoraMoonIcon className="size-[18px]" />}
		</button>
	);
}
