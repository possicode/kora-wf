import { useEffect, useState } from "react";
import { subscribeRunChanges } from "../api.ts";

/** 订阅 run 变化，返回重拉信号；runId 为 null 时任意 run 都触发。 */
export function useRunChanges(runId: string | null): number {
  const [tick, setTick] = useState(0);

  useEffect(() => subscribeRunChanges(runId, () => setTick((value) => value + 1)), [runId]);

  return tick;
}
