import type { BoardOverview } from "@possicode/kora-wf-board-contract";
import { fetchOverview } from "@src/apis";
import { useLiveResource } from "@src/hooks";

interface UseRunListResult {
	overview: BoardOverview | null;
	loading: boolean;
}

/** run 列表 Hook：首屏概览 + SSE 变化重拉；重拉失败保留上一次数据。 */
export function useRunList(): UseRunListResult {
	const { data, loading } = useLiveResource(null, fetchOverview);
	return { overview: data, loading };
}
