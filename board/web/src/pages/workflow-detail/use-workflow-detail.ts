import { useState } from "react";
import type { WorkflowDetail } from "@possicode/kora-wf-board-contract";
import { fetchWorkflow } from "@src/apis";
import { useMount } from "@src/hooks";

interface UseWorkflowDetailResult {
	detail: WorkflowDetail | null;
	loading: boolean;
}

/**
 * 工作流详情 Hook：只在进入页面时拉一次。
 * 定义来自工作流目录而非 run，不受 run-changed 推送影响，因此不订阅 SSE。
 */
export function useWorkflowDetail(workflowId: string): UseWorkflowDetailResult {
	const [detail, setDetail] = useState<WorkflowDetail | null>(null);
	const [loading, setLoading] = useState(true);

	useMount(() => {
		let cancelled = false;
		void fetchWorkflow(workflowId).then((next) => {
			if (cancelled) return;
			setDetail(next);
			setLoading(false);
		});
		return () => {
			cancelled = true;
		};
	});

	return { detail, loading };
}
