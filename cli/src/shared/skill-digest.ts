import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";

/** 按 `/` 排序列出目录内全部普通文件；遇到链接或特殊文件直接报错。 */
export async function listSkillFiles(directory: string, prefix = ""): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      files.push(...(await listSkillFiles(path.join(directory, entry.name), relative)));
    } else if (entry.isFile()) {
      files.push(relative);
    } else {
      throw new Error(`目录包含不支持的链接或特殊文件：${path.join(directory, entry.name)}`);
    }
  }
  return files;
}

/** 技能目录摘要：按相对路径与文件内容计算，与 mtime、目录遍历顺序无关。 */
export async function digestSkillDirectory(directory: string): Promise<string> {
  const hash = createHash("sha256");
  for (const relative of await listSkillFiles(directory)) {
    const content = await readFile(path.join(directory, ...relative.split("/")));
    hash.update(relative);
    hash.update("\0");
    hash.update(content);
    hash.update("\0");
  }
  return `sha256:${hash.digest("hex")}`;
}
