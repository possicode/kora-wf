import { useCallback, useEffect, useState } from "react";
import { subscribeRunChanges } from "@src/apis";
import { useMount } from "./use-mount";

interface UseLiveResourceResult<T> {
	/** 数据：首屏加载失败时为 null，由页面展示空态；失败提示已由请求层统一处理 */
	data: T | null;
	/** 首屏是否加载中；SSE 重拉期间保持 false，避免页面闪烁 */
	loading: boolean;
}

/**
 * 首屏拉取 + SSE 变化重拉。
 * - runId 为 null：订阅全部 run（列表页）。
 * - 传 runId：只订阅该 run（详情页）。
 * 重拉失败保留上一次数据。
 */
export function useLiveResource<T>(
	runId: string | null,
	loader: () => Promise<T | null>,
): UseLiveResourceResult<T> {
	const [data, setData] = useState<T | null>(null);
	const [loading, setLoading] = useState(true);

	const load = useCallback(async (): Promise<void> => {
		const next = await loader();
		setLoading(false);
		if (next) setData(next);
	}, [loader]);

	useMount(() => {
		void load();
	});

	useEffect(() => subscribeRunChanges(runId, () => void load()), [runId, load]);

	return { data, loading };
}
