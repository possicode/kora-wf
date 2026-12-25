import type { BoardOverview } from "@possicode/kora-wf-board-contract";
import { useCallback, useEffect, useState } from "react";
import { fetchOverview } from "@src/apis";
import { useLiveResource } from "@src/hooks";

interface UseRunListResult {
	overview: BoardOverview | null;
	loading: boolean;
	onPageChange: (page: number) => void;
}

/** run 列表 Hook：分页拉取概览 + SSE 变化重拉当前页；重拉失败保留上一次数据。 */
export function useRunList(): UseRunListResult {
	const [page, setPage] = useState(1);
	const loader = useCallback(() => fetchOverview(page), [page]);
	const { data, loading } = useLiveResource(null, loader);

	// 当前页超出总页数时（如 run 被删除）退回末页；data.page === page 保证只同步当前页的响应
	useEffect(() => {
		if (data && data.page === page && page > data.total_pages) setPage(data.total_pages);
	}, [data, page]);

	return { overview: data, loading, onPageChange: setPage };
}
