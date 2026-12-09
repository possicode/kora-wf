import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { formatDiagnostic, inspectWorkflowText, WORKFLOW_NAME } from "@possicode/kora-wf-engine";
import type { WorkflowDetail } from "@possicode/kora-wf-board-contract";
import { GENERAL_RES_CODE, WORKFLOW_RES_CODE } from "@possicode/kora-wf-board-contract";
import { BoardError, errorMessage } from "../errors.ts";
import { resolveWorkflowDir, type Workspace } from "../workspace.ts";

const CODE = WORKFLOW_RES_CODE.FIND_WORKFLOW_DETAIL;

/**
 * 读取工作流目录中的一份定义，供详情页画图。
 * 与清单（engine listWorkflows）同一套查找规则：文件名即 id，id 与文件名不一致视为不存在。
 * 只做结构解析，不跑图 / 技能等运行规则：页面只读展示，运行前由 start 完整校验。
 */
export async function loadWorkflowDetail(
  workspace: Workspace,
  workflowId: string,
): Promise<WorkflowDetail> {
  // workflowId 会拼进路径，这里不依赖调用方的校验
  if (!WORKFLOW_NAME.test(workflowId)) {
    throw new BoardError(GENERAL_RES_CODE.PARAM_ERROR, `invalid workflow id ${workflowId}`);
  }
  const dir = resolveWorkflowDir(workspace);
  if (dir === null) throw new BoardError(CODE.WORKFLOW_DIR_MISSING);

  const source = path.join(dir, `${workflowId}.yaml`);
  if (!existsSync(source)) throw new BoardError(CODE.WORKFLOW_NOT_FOUND, workflowId);

  let text: string;
  try {
    text = await readFile(source, "utf8");
  } catch (error) {
    throw new BoardError(CODE.WORKFLOW_INVALID, `${source}: ${errorMessage(error)}`);
  }
  const inspection = inspectWorkflowText(text, []);
  if (!inspection.success) {
    const reasons = inspection.diagnostics
      .filter((diagnostic) => diagnostic.severity === "error")
      .map((diagnostic) => formatDiagnostic(diagnostic));
    throw new BoardError(CODE.WORKFLOW_INVALID, `${source}: ${reasons.join("; ")}`);
  }
  if (inspection.workflow.id !== workflowId) {
    throw new BoardError(CODE.WORKFLOW_NOT_FOUND, workflowId);
  }
  return { source, workflow: inspection.workflow };
}
