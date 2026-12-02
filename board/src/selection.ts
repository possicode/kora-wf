import { useCallback, useEffect, useState } from "react";

/** 页面选择状态全部放在 URL 查询参数里，刷新后保留。 */
export interface Selection {
  workflow?: string;
  /** 不带 run 表示「跟随最新 run」。 */
  run?: string;
}

function read(): Selection {
  const params = new URLSearchParams(window.location.search);
  const selection: Selection = {};
  const workflow = params.get("workflow");
  const run = params.get("run");
  if (workflow) selection.workflow = workflow;
  if (run) selection.run = run;
  return selection;
}

export function useSelection(): [Selection, (next: Selection, replace?: boolean) => void] {
  const [selection, setSelection] = useState(read);

  useEffect(() => {
    const onPop = () => setSelection(read());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const update = useCallback((next: Selection, replace = false) => {
    const params = new URLSearchParams();
    if (next.workflow) params.set("workflow", next.workflow);
    if (next.run) params.set("run", next.run);
    const query = params.toString();
    const url = query ? `?${query}` : window.location.pathname;
    if (replace) window.history.replaceState(null, "", url);
    else window.history.pushState(null, "", url);
    setSelection(next);
  }, []);

  return [selection, update];
}
