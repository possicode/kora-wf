import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  mkdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { bundleChecks, inspectWorkflowText } from "@possicode/kora-wf-engine";
import { lstatOrUndefined } from "../shared/fs.ts";
import { digestSkillDirectory, listSkillFiles } from "../shared/skill-digest.ts";
import { type ZipFile, createZip } from "../shared/zip.ts";
import {
  EXTERNAL_LOCK_FILE,
  type ExternalLock,
  bundleWorkflowError,
  readBundleExternalSkills,
  readBundleSkills,
} from "./read.ts";

export interface PackOptions {
  bundleRoot: string;
  /** 输出 zip 路径；省略时写到当前目录的 `<workflow id>.zip`。 */
  output?: string;
  /** 允许覆盖已存在的输出文件。 */
  force?: boolean;
}

export interface PackResult {
  bundleRoot: string;
  output: string;
  workflowId: string;
  skills: string[];
  externalSkills: string[];
  files: string[];
  bytes: number;
}

/**
 * 把 bundle 打包成 zip。打包前按安装时的同一套规则校验 bundle 自洽
 * （图与引用、命名约定、技能文档契约、外部技能快照），技能只认 bundle 内的，不参考已安装技能。
 * 外部技能快照必须位于 `external/`，其摘要清单在打包时生成并写入 zip。
 */
export async function packBundle({
  bundleRoot,
  output,
  force = false,
}: PackOptions): Promise<PackResult> {
  const root = path.resolve(bundleRoot);
  const rootStats = await lstatOrUndefined(root);
  if (!rootStats?.isDirectory()) throw new Error(`bundle 不存在或不是目录：${root}`);

  const workflowPath = path.join(root, "workflow.yaml");
  const workflowStats = await lstatOrUndefined(workflowPath);
  if (!workflowStats?.isFile()) {
    throw new Error(`workflow.yaml 缺失或不是文件：${workflowPath}`);
  }
  const workflowText = await readFile(workflowPath, "utf8");
  const skills = await readBundleSkills(root);
  const externalSkills = await readBundleExternalSkills(root);
  const overlap = skills.filter((skill) => externalSkills.includes(skill));
  if (overlap.length > 0) {
    throw new Error(`external 中的技能不能与 skills 重名：${overlap.join("、")}`);
  }

  const bundled = new Set(skills);
  const externalSet = new Set(externalSkills);
  const inspection = inspectWorkflowText(
    workflowText,
    bundleChecks({
      skillExists: (skill) => bundled.has(skill),
      resolveExternalSkill: (skill) => (externalSet.has(skill) ? skill : undefined),
      readSkill: (skill) =>
        bundled.has(skill)
          ? readFileSync(path.join(root, "skills", skill, "SKILL.md"), "utf8")
          : undefined,
    }),
  );
  if (!inspection.success) throw bundleWorkflowError(workflowPath, inspection.diagnostics);
  const { workflow } = inspection;
  const workflowId = workflow.id;

  const usedExternal = new Set(workflow.nodes.flatMap((node) => node.uses));
  const unusedExternal = externalSkills.filter((skill) => !usedExternal.has(skill));
  if (unusedExternal.length > 0) {
    throw new Error(`external 中的技能未被 workflow 使用：${unusedExternal.join("、")}`);
  }

  const lock: ExternalLock = { schema_version: 1, skills: {} };
  for (const skill of externalSkills) {
    lock.skills[skill] = {
      digest: await digestSkillDirectory(path.join(root, "external", skill)),
    };
  }

  const files: ZipFile[] = [{ name: "workflow.yaml", data: Buffer.from(workflowText) }];
  for (const skill of skills) {
    const skillRoot = path.join(root, "skills", skill);
    for (const relative of await listSkillFiles(skillRoot)) {
      files.push({
        name: `skills/${skill}/${relative}`,
        data: await readFile(path.join(skillRoot, ...relative.split("/"))),
      });
    }
  }
  for (const skill of externalSkills) {
    const skillRoot = path.join(root, "external", skill);
    for (const relative of await listSkillFiles(skillRoot)) {
      files.push({
        name: `external/${skill}/${relative}`,
        data: await readFile(path.join(skillRoot, ...relative.split("/"))),
      });
    }
  }
  if (externalSkills.length > 0) {
    files.push({
      name: EXTERNAL_LOCK_FILE,
      data: Buffer.from(`${JSON.stringify(lock, null, 2)}\n`),
    });
  }

  const outputPath = path.resolve(output ?? `${workflowId}.zip`);
  if (path.extname(outputPath).toLowerCase() !== ".zip") {
    throw new Error(`输出路径必须以 .zip 结尾：${outputPath}`);
  }
  if (!force && (await lstatOrUndefined(outputPath))) {
    throw new Error(`输出文件已存在：${outputPath}（加 --force 覆盖）`);
  }

  const archive = createZip(files);
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeAtomically(outputPath, archive);

  return {
    bundleRoot: root,
    output: outputPath,
    workflowId,
    skills,
    externalSkills,
    files: files.map((file) => file.name),
    bytes: archive.length,
  };
}

async function writeAtomically(filePath: string, data: Buffer): Promise<void> {
  const temporary = path.join(
    path.dirname(filePath),
    `.kora-wf-pack-${process.pid}-${randomUUID()}`,
  );
  try {
    await writeFile(temporary, data);
    await rename(temporary, filePath);
  } finally {
    await rm(temporary, { force: true });
  }
}
