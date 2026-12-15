import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  mkdir,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { bundleChecks, inspectWorkflowText } from "@possicode/kora-wf-engine";
import { lstatOrUndefined } from "../shared/fs.ts";
import { type ZipFile, createZip } from "../shared/zip.ts";
import { bundleWorkflowError, readBundleSkills } from "./read.ts";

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
  files: string[];
  bytes: number;
}

/**
 * 把 bundle 打包成 zip。打包前按安装时的同一套规则校验 bundle 自洽
 * （图与引用、命名约定、技能文档契约），技能只认 bundle 内的，不参考已安装技能。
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

  const bundled = new Set(skills);
  const inspection = inspectWorkflowText(
    workflowText,
    bundleChecks({
      skillExists: (skill) => bundled.has(skill),
      readSkill: (skill) =>
        bundled.has(skill)
          ? readFileSync(path.join(root, "skills", skill, "SKILL.md"), "utf8")
          : undefined,
    }),
  );
  if (!inspection.success) throw bundleWorkflowError(workflowPath, inspection.diagnostics);
  const workflowId = inspection.workflow.id;

  const files: ZipFile[] = [{ name: "workflow.yaml", data: Buffer.from(workflowText) }];
  for (const skill of skills) {
    const skillRoot = path.join(root, "skills", skill);
    for (const relative of await listFiles(skillRoot)) {
      files.push({
        name: `skills/${skill}/${relative}`,
        data: await readFile(path.join(skillRoot, ...relative.split("/"))),
      });
    }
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
    files: files.map((file) => file.name),
    bytes: archive.length,
  };
}

/** 归档内路径按 `/` 排序，保证同样的 bundle 得到同样的 zip。 */
async function listFiles(directory: string, prefix = ""): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      files.push(...(await listFiles(path.join(directory, entry.name), relative)));
    } else if (entry.isFile()) {
      files.push(relative);
    } else {
      throw new Error(`bundle 包含不支持的链接或特殊文件：${path.join(directory, entry.name)}`);
    }
  }
  return files;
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
