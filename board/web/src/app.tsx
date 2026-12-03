import { Navigate, Route, Routes } from "react-router";
import { RunDetailPage } from "./run-detail/run-detail-page.tsx";
import { RunListPage } from "./run-list/run-list-page.tsx";

export function App() {
  return (
    <div className="flex h-full flex-col bg-slate-50 text-slate-800">
      <header className="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-2">
        <h1 className="font-semibold">kora-wf board</h1>
        <span className="hidden text-xs text-slate-400 sm:inline">
          只读面板，启动 / 继续 / 重跑都通过复制指令完成
        </span>
      </header>
      <Routes>
        <Route path="/" element={<RunListPage />} />
        <Route path="/runs/:runId" element={<RunDetailPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </div>
  );
}
