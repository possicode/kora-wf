import { cp, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * 把随包发布的技能源（.agents/skills）同步到 cli/skills。
 * 该目录是构建产物、已在 .gitignore 中，无需在打包后删除；
 * 每次执行前整目录重建，保证不与源目录留下残差。
 */
const packageRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const repositoryRoot = path.resolve(packageRoot, "..");
const skillsRoot = path.join(packageRoot, "skills");

await rm(skillsRoot, { recursive: true, force: true });
await mkdir(skillsRoot, { recursive: true });
await cp(path.join(repositoryRoot, ".agents", "skills"), skillsRoot, {
  recursive: true,
});

process.stdout.write(`Prepared packaged skills at ${skillsRoot}\n`);
