import type { Theme } from "../lib/theme.ts";

/**
 * 流程图 SVG 色板：Background 网格点、边线与箭头是 SVG 属性，吃不到 CSS 变量，
 * 由组件按当前主题从这里取色；DOM 部分（节点卡片、边标签）仍走 Tailwind 令牌。
 */
export interface FlowPalette {
	/** 背景网格点 */
	grid: string;
	/** 常规边线 */
	edge: string;
	/** 常规边箭头（比边线深半档，白底上更清晰） */
	arrow: string;
	/** 激活边（指向执行中节点）：品牌主色紫 */
	active: string;
}

export const FLOW_PALETTE: Record<Theme, FlowPalette> = {
	light: {
		grid: "#e3e6eb",
		edge: "#b6c2d1",
		arrow: "#94a3b8",
		active: "#9b8afb", // --c01
	},
	dark: {
		grid: "#23272e",
		edge: "#3d4454",
		arrow: "#525c70",
		active: "#b3a4fc", // --c02
	},
};
