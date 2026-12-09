import { useEffect, useState } from "react";
import type { WorkflowDetail } from "@possicode/kora-wf-board-contract";
import { fetchWorkflow } from "@src/apis";

interface UseWorkflowDefinitionResult {
	detail: WorkflowDetail | null;
	loading: boolean;
}

interface Snapshot {
	/** 该快照对应的 workflow id；与当前选中项不同即视为未就绪。 */
	id: string | null;
	detail: WorkflowDetail | null;
	loading: boolean;
}

/**
 * 按选中项拉取工作流定义：切换卡片时重拉一次。
 * 定义来自工作流目录而非 run，不受 run-changed 推送影响，因此不订阅 SSE。
 */
export function useWorkflowDefinition(workflowId: string | null): UseWorkflowDefinitionResult {
	const [snapshot, setSnapshot] = useState<Snapshot>({ id: null, detail: null, loading: false });

	useEffect(() => {
		if (workflowId === null) return;
		let cancelled = false;
		setSnapshot({ id: workflowId, detail: null, loading: true });
		void fetchWorkflow(workflowId).then((detail) => {
			if (!cancelled) setSnapshot({ id: workflowId, detail, loading: false });
		});
		return () => {
			cancelled = true;
		};
	}, [workflowId]);

	// 切换瞬间旧快照已不对应当前选中项，直接当作未就绪，避免闪出上一张图
	const ready = snapshot.id === workflowId;
	return {
		detail: ready ? snapshot.detail : null,
		loading: ready ? snapshot.loading : workflowId !== null,
	};
}
