import YAML from "yaml";
import {
  CheckStage,
  type Diagnostic,
  DiagnosticCode,
  DiagnosticResult,
  type WorkflowCheck,
  nodePath,
} from "../../definition/check.ts";
import type { WorkflowNode } from "../../definition/schema.ts";
import { reportStatuses } from "../../protocol/commands.ts";

/**
 * 节点技能文档（SKILL.md）契约，与 `kw-orchestrate-generate/assets/node-skill-template.md` 保持一致：
 * - frontmatter `name` 与 workflow 中的 skill 一致；
 * - `## 输入与输出` 只分 `### 输入` 与 `### 输出`，并以 `` `名称` `` 写出该节点全部 inputs / outputs 键；
 * - 不写产物路径（路径与类型只在 workflow YAML 声明）；
 * - `## 节点结果判定` 说明 `completed`，只声明协议内的状态，并解释每个分支键；
 * - 不重复驱动技能的协议（context.yaml、output_directory、run.json、ticket）。
 */

export interface SkillDocExpectation {
  name: string;
  inputs: readonly string[];
  outputs: readonly string[];
  /** 节点产物的声明路径；含 `.` 或 `/` 的路径不能出现在文档中。 */
  outputPaths: readonly string[];
  branches: readonly string[];
  /** 节点 skill_dependencies 声明的外部技能；适配技能正文必须逐一点名。 */
  externals?: readonly string[];
}

/**
 * 单份技能文档的检查结果。脱离工作流单独检查时没有节点与严重级别，
 * 接入规则（skillDocs）时统一转成 error 级 Diagnostic；code 与 Diagnostic 共用同一张表。
 */
export type SkillDocIssue = Pick<Diagnostic, "code" | "message">;

const IO_SECTION = "输入与输出";
const RESULT_SECTION = "节点结果判定";
const IO_SUBSECTIONS = ["输入", "输出"];
const PROTOCOL_TERMS = /context\.yaml|output_directory|run\.json|ticket/;
const STATUS_LINE = /^-\s+`([a-z_]+)`\s*[：:]/gm;
const allowedStatuses = new Set<string>(reportStatuses);

/** 检查一份技能文档是否满足给定期望；纯函数，供 skillDocs 与模板自检共用。 */
export function inspectSkillDoc(text: string, expected: SkillDocExpectation): SkillDocIssue[] {
  const markdown = text.replaceAll("\r\n", "\n");
  const issues: SkillDocIssue[] = [];
  const issue = (code: DiagnosticCode, message: string) => issues.push({ code, message });

  const frontmatter = readFrontmatter(markdown);
  if (!frontmatter) {
    issue(DiagnosticCode.SKILL_DOC_FRONTMATTER, "SKILL.md must start with YAML frontmatter");
  } else if (frontmatter.name !== expected.name) {
    issue(
      DiagnosticCode.SKILL_DOC_NAME_MISMATCH,
      `frontmatter name "${String(frontmatter.name)}" must equal "${expected.name}"`,
    );
  }

  const io = markdownSection(markdown, IO_SECTION);
  if (io === undefined) {
    issue(DiagnosticCode.SKILL_DOC_MISSING_SECTION, `missing section "## ${IO_SECTION}"`);
  } else {
    const subsections = Array.from(io.matchAll(/^### (.+)$/gm), (match) => match[1]?.trim());
    if (subsections.join("\n") !== IO_SUBSECTIONS.join("\n")) {
      issue(DiagnosticCode.SKILL_DOC_IO_LAYOUT, `"## ${IO_SECTION}" must contain only "### 输入" and "### 输出"`);
    }
    for (const name of [...expected.inputs, ...expected.outputs]) {
      if (!io.includes(`\`${name}\``)) {
        issue(DiagnosticCode.SKILL_DOC_MISSING_IO, `"## ${IO_SECTION}" must describe \`${name}\``);
      }
    }
  }

  for (const outputPath of expected.outputPaths) {
    if (/[./]/.test(outputPath) && markdown.includes(outputPath)) {
      issue(
        DiagnosticCode.SKILL_DOC_OUTPUT_PATH,
        `must not mention output path "${outputPath}"; declare it only in workflow YAML`,
      );
    }
  }

  const results = markdownSection(markdown, RESULT_SECTION);
  if (results === undefined) {
    issue(DiagnosticCode.SKILL_DOC_MISSING_SECTION, `missing section "## ${RESULT_SECTION}"`);
  } else {
    if (!results.includes("`completed`")) {
      issue(DiagnosticCode.SKILL_DOC_MISSING_COMPLETED, `"## ${RESULT_SECTION}" must explain \`completed\``);
    }
    for (const match of results.matchAll(STATUS_LINE)) {
      const status = match[1] ?? "";
      if (!allowedStatuses.has(status)) {
        issue(
          DiagnosticCode.SKILL_DOC_UNKNOWN_STATUS,
          `"## ${RESULT_SECTION}" declares unknown status "${status}"`,
        );
      }
    }
    for (const branch of expected.branches) {
      if (!results.includes(`\`${branch}\``)) {
        issue(
          DiagnosticCode.SKILL_DOC_MISSING_BRANCH,
          `"## ${RESULT_SECTION}" must explain branch \`${branch}\``,
        );
      }
    }
  }

  const term = PROTOCOL_TERMS.exec(markdown)?.[0];
  if (term) {
    issue(DiagnosticCode.SKILL_DOC_PROTOCOL_TERM, `must not repeat driver protocol term "${term}"`);
  }
  for (const external of expected.externals ?? []) {
    if (!markdown.includes(`\`${external}\``)) {
      issue(
        DiagnosticCode.SKILL_DOC_MISSING_EXTERNAL,
        `SKILL.md must reference external skill \`${external}\``,
      );
    }
  }
  return issues;
}

/**
 * 每个节点的技能文档满足契约。readSkill 返回 undefined 表示不检查该技能
 * （例如未随草稿提供的已安装技能），由调用方决定检查范围。
 */
export function skillDocs(readSkill: (skill: string) => string | undefined): WorkflowCheck {
  return {
    stage: CheckStage.SEMANTICS,
    run(workflow) {
      const diagnostics: Diagnostic[] = [];
      workflow.nodes.forEach((node, index) => {
        const text = readSkill(node.skill);
        if (text === undefined) return;
        for (const issue of inspectSkillDoc(text, expectationOf(node))) {
          diagnostics.push(
            DiagnosticResult.error(
              issue.code,
              `Skill "${node.skill}" (node "${node.id}"): ${issue.message}`,
              { node_id: node.id, path: `${nodePath(index)}.skill` },
            ),
          );
        }
      });
      return diagnostics;
    },
  };
}

function expectationOf(node: WorkflowNode): SkillDocExpectation {
  return {
    name: node.skill,
    inputs: Object.keys(node.inputs),
    outputs: Object.keys(node.outputs),
    outputPaths: Object.values(node.outputs).map((output) => output.path),
    branches: Object.keys(node.branch ?? {}),
    externals: node.skill_dependencies,
  };
}

function readFrontmatter(markdown: string): Record<string, unknown> | undefined {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(markdown);
  if (!match) return undefined;
  try {
    const parsed: unknown = YAML.parse(match[1] ?? "");
    return parsed !== null && typeof parsed === "object" ? (parsed as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** 二级标题下到下一个二级标题之前的内容；没有该标题返回 undefined。 */
function markdownSection(markdown: string, heading: string): string | undefined {
  const marker = `## ${heading}\n`;
  let start = 0;
  if (!markdown.startsWith(marker)) {
    const found = markdown.indexOf(`\n${marker}`);
    if (found === -1) return undefined;
    start = found + 1;
  }
  const contentStart = start + marker.length;
  const next = markdown.indexOf("\n## ", contentStart);
  return markdown.slice(contentStart, next === -1 ? markdown.length : next);
}
