import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * 工作区约定，与 engine 宿主适配层（engine/src/bin.ts）保持一致：
 * - run 存放在 <工作目录>/.workflow/runs/；
 * - 工作流 YAML 在 kora-wf 技能目录的 workflows/ 下；
 * - kora-wf 技能先找项目级 <工作目录>/.agents/skills，再找用户级 ~/.agents/skills，不合并两处。
 */
export interface Workspace {
  root: string;
  home: string;
  /** `<工作目录>/.workflow/runs`：board 只读这一处。 */
  runsDir: string;
}

export function createWorkspace(root: string, home: string = os.homedir()): Workspace {
  const resolved = path.resolve(root);
  return {
    root: resolved,
    home,
    runsDir: path.join(resolved, ".workflow", "runs"),
  };
}

/** 当前生效的工作流目录；两处都未安装 kora-wf 技能时为 null。每次调用重新检查，安装后无需重启。 */
export function resolveWorkflowDir(workspace: Workspace): string | null {
  for (const base of [workspace.root, workspace.home]) {
    const skillDir = path.join(base, ".agents", "skills", "kora-wf");
    if (existsSync(path.join(skillDir, "SKILL.md"))) return path.join(skillDir, "workflows");
  }
  return null;
}

/** 单个 run 的两个文件；`.workflow/runs/` 下的路径只在这里拼接。 */
export function runFiles(workspace: Workspace, runId: string): { state: string; snapshot: string } {
  const runDir = path.join(workspace.runsDir, runId);
  return {
    state: path.join(runDir, "run.json"),
    snapshot: path.join(runDir, "workflow.json"),
  };
}
