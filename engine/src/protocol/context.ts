import type { JsonObject } from "./json.ts";

/**
 * Engine 与节点技能之间的契约：context.yaml 的结构，以及其中出现的产物与问答类型。
 */

/** 产物类型。新增类型时同步在 artifacts/kinds.ts 注册检查规则（编译器会强制）。 */
export enum ArtifactType {
  FILE = "file",
  DIRECTORY = "directory",
}

/** 已收集产物：绝对路径 + 类型。 */
export interface ArtifactRecord {
  path: string;
  type: ArtifactType;
}

/** 节点产物声明：相对 output_directory 的路径、类型、是否必须产出。 */
export interface OutputSpec {
  path: string;
  type: ArtifactType;
  required: boolean;
}

/** 节点与用户的一轮问答；answer 缺省表示还在等待回答。 */
export interface Interaction {
  question: string;
  answer?: string | undefined;
}

/** 外部技能引用：名称与宿主解析出的技能目录绝对路径。 */
export interface ExternalSkillRef {
  name: string;
  /** 技能目录绝对路径，适配技能从该目录读取 SKILL.md 及引用资源。 */
  path: string;
}

/** 写入 context.yaml 的节点执行上下文。 */
export interface NodeContext {
  run_id: string;
  workflow: string;
  node: { id: string; name?: string; skill: string };
  /** 本次执行在时间线上的序号。 */
  step: number;
  workspace_root: string;
  output_directory: string;
  /** 已解析的输入：模板被替换为参数值、上游产物的绝对路径或 null（可选引用无值）。 */
  inputs: JsonObject;
  outputs: Record<string, OutputSpec>;
  /** 分支节点可选的分支键；非分支节点为空。 */
  branches: string[];
  /** 本次执行中已发生的问答。 */
  interactions: Interaction[];
  /** 节点 skill_dependencies 声明的外部技能解析结果；没有依赖技能时为空。 */
  skill_dependencies: ExternalSkillRef[];
}
