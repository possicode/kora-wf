import { useCallback, useEffect, useState } from "react";
import type { RunDetail } from "@possicode/kora-wf-board-contract";
import { fetchRun, subscribeRunChanges } from "@src/apis";
import { useMount } from "@src/hooks";

export interface UseRunDetailResult {
	/** run 详情：首屏加载失败时为 null，页面展示空态；失败提示已由请求层统一处理 */
	detail: RunDetail | null;
	/** 首屏是否加载中；SSE 重拉期间保持 false，避免流程图闪烁 */
	loading: boolean;
}

/**
 * run 详情 Hook：维护详情数据与首屏加载态。
 * 首屏由 useMount 发起；SSE 订阅单独处理，当前 run 变化时重拉，失败保留上一次数据。
 */
export function useRunDetail(runId: string): UseRunDetailResult {
	const [detail, setDetail] = useState<RunDetail | null>(null);
	const [loading, setLoading] = useState(true);

	const load = useCallback(async (): Promise<void> => {
		const data = await fetchRun(runId);
		setLoading(false);
		if (data) setDetail(data);
	}, [runId]);

	useMount(() => {
		void load();
	});

	useEffect(() => subscribeRunChanges(runId, () => void load()), [runId, load]);

	return { detail, loading };
}
