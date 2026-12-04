import { useCallback } from "react";
import type { RunDetail } from "@possicode/kora-wf-board-contract";
import { fetchRun } from "@src/apis";
import { useLiveResource } from "@src/hooks";

interface UseRunDetailResult {
	detail: RunDetail | null;
	loading: boolean;
}

/** run 详情 Hook：首屏详情 + 该 run 变化时重拉；重拉失败保留上一次数据。 */
export function useRunDetail(runId: string): UseRunDetailResult {
	const loader = useCallback(() => fetchRun(runId), [runId]);
	const { data, loading } = useLiveResource(runId, loader);
	return { detail: data, loading };
}
