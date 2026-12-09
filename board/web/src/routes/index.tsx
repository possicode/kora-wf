import { createBrowserRouter, Navigate } from "react-router";
import { AppLayout } from "@src/components";
import { RunDetailPage } from "@src/pages/run-detail";
import { RunListPage } from "@src/pages/run-list";
import { WorkflowDetailPage } from "@src/pages/workflow-detail";
import { WorkflowListPage } from "@src/pages/workflow-list";

const router = createBrowserRouter([
	{
		path: "/",
		Component: AppLayout,
		children: [
			{ index: true, Component: RunListPage },
			{ path: "runs/:runId", Component: RunDetailPage },
			{ path: "workflows", Component: WorkflowListPage },
			{ path: "workflows/:workflowId", Component: WorkflowDetailPage },
			{ path: "*", element: <Navigate to="/" replace /> },
		],
	},
]);

export default router;
