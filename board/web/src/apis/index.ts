import { BOARD_EVENT, GENERAL_RES_CODE } from "@possicode/kora-wf-board-contract";
import type {
	BoardOverview,
	RunChangedEvent,
	RunDetail,
	WorkflowDetail,
} from "@possicode/kora-wf-board-contract";
import request from "./request";

/**
 * 接口失败由请求层统一提示并返回失败结构，这里只按 code 取出数据：
 * 成功返回数据，失败返回 null，调用方无需处理异常。
 */

/** 首页：工作区信息、可用工作流与当前页 run 列表。 */
export async function fetchOverview(page = 1): Promise<BoardOverview | null> {
	const { code, data } = await request.post<BoardOverview>("/api/overview", { page });
	return code === GENERAL_RES_CODE.SUCCESS.code ? data : null;
}

/** 详情：单个 run 的快照与节点状态。 */
export async function fetchRun(runId: string): Promise<RunDetail | null> {
	const { code, data } = await request.post<RunDetail>("/api/run", { run_id: runId });
	return code === GENERAL_RES_CODE.SUCCESS.code ? data : null;
}

/** 工作流详情：工作流目录中当前版本的定义，只画图不叠加状态。 */
export async function fetchWorkflow(workflowId: string): Promise<WorkflowDetail | null> {
	const { code, data } = await request.post<WorkflowDetail>("/api/workflow", { workflow_id: workflowId });
	return code === GENERAL_RES_CODE.SUCCESS.code ? data : null;
}

/**
 * 订阅 engine 经 board 转发的 run 变化。
 * - runId 为 null：任意 run 变化都触发（列表页）。
 * - 传 runId：只有该 run 的变化才触发（详情页）。
 * 断线重连成功一律触发一次，因为期间可能漏过通知。返回取消函数。
 */
export function subscribeRunChanges(runId: string | null, onChange: () => void): () => void {
	const source = new EventSource("/api/events");
	let opened = false;

	const onRunChanged = (event: Event) => {
		if (runId === null) return onChange();
		try {
			const payload = JSON.parse((event as MessageEvent<string>).data) as RunChangedEvent;
			if (payload.run_id === runId) onChange();
		} catch {
			// 事件格式异常时保守重拉，避免漏更新
			onChange();
		}
	};

	source.addEventListener(BOARD_EVENT.RUN_CHANGED, onRunChanged);
	source.addEventListener("open", () => {
		// 首次连接不需要重拉；重连说明期间可能漏了通知
		if (opened) onChange();
		opened = true;
	});
	return () => source.close();
}
