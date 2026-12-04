/**
 * 合并 className：过滤 falsy 后以空格连接。
 * 参考项目用 clsx，这里取最小等价物，避免为单一用途引入依赖。
 */
export function cx(...parts: Array<string | false | null | undefined>): string {
	return parts.filter(Boolean).join(" ");
}
