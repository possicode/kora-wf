import { useEffect } from "react";

/** 组件挂载时执行回调，可返回清理函数。 */
export function useMount(callback: () => void | (() => void)): void {
	useEffect(() => callback(), []);
}
