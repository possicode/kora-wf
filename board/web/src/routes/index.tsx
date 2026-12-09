import { createBrowserRouter, Navigate } from "react-router";
import { AppLayout } from "@src/components";
import { RunDetailPage } from "@src/pages/run-detail";
import { RunListPage } from "@src/pages/run-list";
import { WorkflowPreviewPage } from "@src/pages/workflow-preview";

const router = createBrowserRouter([
	{
		path: "/",
		Component: AppLayout,
		children: [
			{ index: true, Component: RunListPage },
			{ path: "runs/:runId", Component: RunDetailPage },
			{ path: "workflows", Component: WorkflowPreviewPage },
			{ path: "*", element: <Navigate to="/" replace /> },
		],
	},
]);

export default router;
