import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * 工作区约定，与 engine 宿主适配层（engine/src/bin.ts）保持一致：
 * - run 存放在 <工作目录>/.workflow/runs/，具体布局由 engine/src/run/layout.ts 定义；
 * - 工作流 YAML 在 kora-wf 技能目录的 assets/workflows/ 下；
 * - kora-wf 技能先找项目级 <工作目录>/.agents/skills，再找用户级 ~/.agents/skills，不合并两处。
 */
export interface Workspace {
  root: string;
  home: string;
  /** `<工作目录>/.workflow`：engine 的数据根，board 只读这一处。 */
  dataDir: string;
}

export function createWorkspace(root: string, home: string = os.homedir()): Workspace {
  const resolved = path.resolve(root);
  return {
    root: resolved,
    home,
    dataDir: path.join(resolved, ".workflow"),
  };
}

/** 当前生效的工作流目录；两处都未安装 kora-wf 技能时为 null。每次调用重新检查，安装后无需重启。 */
export function resolveWorkflowDir(workspace: Workspace): string | null {
  for (const base of [workspace.root, workspace.home]) {
    const skillDir = path.join(base, ".agents", "skills", "kora-wf");
    if (existsSync(path.join(skillDir, "SKILL.md"))) return path.join(skillDir, "assets", "workflows");
  }
  return null;
}
