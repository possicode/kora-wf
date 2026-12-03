import { useCallback, useEffect, useState } from "react";
import type { BoardOverview } from "@possicode/kora-wf-board-contract";
import { fetchOverview, subscribeRunChanges } from "@src/apis";
import { useMount } from "@src/hooks";

export interface UseRunListResult {
	/** 工作区概览：首屏加载失败时为 null，页面展示空态；失败提示已由请求层统一处理 */
	overview: BoardOverview | null;
	/** 首屏是否加载中；SSE 重拉期间保持 false，避免列表闪烁 */
	loading: boolean;
}

/**
 * run 列表 Hook：维护概览数据与首屏加载态。
 * 首屏由 useMount 发起；SSE 订阅单独处理，run 变化时重拉，失败保留上一次数据。
 */
export function useRunList(): UseRunListResult {
	const [overview, setOverview] = useState<BoardOverview | null>(null);
	const [loading, setLoading] = useState(true);

	const load = useCallback(async (): Promise<void> => {
		const data = await fetchOverview();
		setLoading(false);
		if (data) setOverview(data);
	}, []);

	useMount(() => {
		void load();
	});

	useEffect(() => subscribeRunChanges(null, () => void load()), [load]);

	return { overview, loading };
}
