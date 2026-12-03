import type { ReactElement } from "react";
import { Navigate, Route, Routes } from "react-router";
import { RunDetailPage } from "./run-detail/run-detail-page.tsx";
import { RunListPage } from "./run-list/run-list-page.tsx";
import { FlowGlyphIcon } from "./ui/icons.tsx";
import { ThemeToggle } from "./ui/theme-toggle.tsx";

export function App(): ReactElement {
	return (
		<div className="flex h-full flex-col bg-c04 text-c07">
			<header className="flex h-14 shrink-0 items-center gap-3 border-b border-c06 bg-c05 px-5">
				<span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-c01 text-white">
					<FlowGlyphIcon className="size-4" />
				</span>
				<h1 className="text-[15px] font-semibold">kora-wf board</h1>
				<span className="hidden text-xs text-c08 sm:inline">
					只读面板，启动 / 继续 / 重跑都通过复制指令完成
				</span>
				<div className="ml-auto">
					<ThemeToggle />
				</div>
			</header>
			<Routes>
				<Route path="/" element={<RunListPage />} />
				<Route path="/runs/:runId" element={<RunDetailPage />} />
				<Route path="*" element={<Navigate to="/" replace />} />
			</Routes>
		</div>
	);
}
