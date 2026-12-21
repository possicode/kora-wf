/**
 * 工作流诊断：校验规则（validation/rules、validation/conventions）的统一产出，也是 `kora-wf lint` 的输出项。
 * 每条诊断的 code 必须来自 DiagnosticCode，消费方可按 code 稳定判断，不依赖 message 文本。
 */

export type DiagnosticSeverity = "error" | "warning";

export enum DiagnosticCode {
  // ─── 读取与结构 ───
  /** lint 读不到工作流文件。 */
  WORKFLOW_UNREADABLE = "workflow_unreadable",
  /** YAML 语法错误或不满足 workflow schema。 */
  INVALID_STRUCTURE = "invalid_structure",
  /** 工作流 id 与来源文件名不一致。 */
  WORKFLOW_ID_MISMATCH = "workflow_id_mismatch",

  // ─── 图 ───
  DUPLICATE_NODE_ID = "duplicate_node_id",
  UNKNOWN_TARGET = "unknown_target",
  DUPLICATE_BRANCH_TARGET = "duplicate_branch_target",
  UNREACHABLE_NODE = "unreachable_node",
  UNREACHABLE_END = "unreachable_end",
  UNBOUNDED_LOOP = "unbounded_loop",

  // ─── 引用 ───
  UNKNOWN_EXPRESSION = "unknown_expression",
  OPTIONAL_REFERENCE_NOT_WHOLE = "optional_reference_not_whole",
  UNKNOWN_PARAM = "unknown_param",
  PARAM_MAY_BE_ABSENT = "param_may_be_absent",
  UNKNOWN_NODE = "unknown_node",
  UNKNOWN_OUTPUT = "unknown_output",
  SELF_REFERENCE = "self_reference",
  OPTIONAL_OUTPUT_REFERENCE = "optional_output_reference",
  NOT_DOMINATING = "not_dominating",

  // ─── 技能与命名约定 ───
  MISSING_SKILL = "missing_skill",
  MISSING_EXTERNAL_SKILL = "missing_external_skill",
  INVALID_SKILL_NAME = "invalid_skill_name",
  RESERVED_WORKFLOW_ID = "reserved_workflow_id",
  RESERVED_SKILL_NAME = "reserved_skill_name",

  // ─── 技能文档契约 ───
  SKILL_DOC_FRONTMATTER = "skill_doc_frontmatter",
  SKILL_DOC_NAME_MISMATCH = "skill_doc_name_mismatch",
  SKILL_DOC_MISSING_SECTION = "skill_doc_missing_section",
  SKILL_DOC_IO_LAYOUT = "skill_doc_io_layout",
  SKILL_DOC_MISSING_IO = "skill_doc_missing_io",
  SKILL_DOC_OUTPUT_PATH = "skill_doc_output_path",
  SKILL_DOC_MISSING_COMPLETED = "skill_doc_missing_completed",
  SKILL_DOC_UNKNOWN_STATUS = "skill_doc_unknown_status",
  SKILL_DOC_MISSING_BRANCH = "skill_doc_missing_branch",
  SKILL_DOC_MISSING_EXTERNAL = "skill_doc_missing_external",
  SKILL_DOC_PROTOCOL_TERM = "skill_doc_protocol_term",
}

export interface Diagnostic {
  code: DiagnosticCode;
  severity: DiagnosticSeverity;
  /** 出问题的节点 id；工作流级问题没有。 */
  node_id?: string;
  /** 字段级位置，如 `nodes[2].inputs.solution`；lint 读文件失败时为文件路径。 */
  path?: string;
  message: string;
}
