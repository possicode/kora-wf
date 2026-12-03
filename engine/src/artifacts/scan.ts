import { lstat } from "node:fs/promises";
import path from "node:path";
import type { ArtifactRecord, OutputSpec } from "../protocol/context.ts";
import { artifactKinds } from "./kinds.ts";

/**
 * 产物检查的两个入口：节点完成时扫描声明的产物；派发时复核被引用的已记录产物。
 * 两者共用同一套类型规则。
 */

export interface OutputScan {
  /** 存在且合格的产物。 */
  outputs: Record<string, ArtifactRecord>;
  /** 面向 agent 的问题描述；为空表示全部合格。 */
  issues: string[];
}

/** 扫描节点输出目录：必需产物缺失记一条问题，可选产物缺失跳过，存在的都必须合格。 */
export async function scanOutputs(
  outputDir: string,
  specs: Record<string, OutputSpec>,
): Promise<OutputScan> {
  const outputs: Record<string, ArtifactRecord> = {};
  const issues: string[] = [];

  for (const [name, spec] of Object.entries(specs)) {
    const record: ArtifactRecord = { path: path.resolve(outputDir, spec.path), type: spec.type };
    const stats = await lstat(record.path).catch(() => undefined);
    if (!stats) {
      if (spec.required) issues.push(`Missing output "${name}" at ${spec.path}`);
      continue;
    }
    const issue = await artifactKinds[spec.type].inspect(record.path, stats);
    if (issue) {
      issues.push(`Output "${name}" ${issue}: ${spec.path}`);
      continue;
    }
    outputs[name] = record;
  }
  return { outputs, issues };
}

/** 复核一个已记录的产物仍然存在且符合类型；返回问题描述，合格返回 undefined。 */
export async function verifyArtifact(record: ArtifactRecord): Promise<string | undefined> {
  const stats = await lstat(record.path).catch(() => undefined);
  if (!stats) return "no longer exists";
  return artifactKinds[record.type].inspect(record.path, stats);
}
