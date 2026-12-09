import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** 模块依赖方向：每一层只能依赖右侧列出的层。 */
const ALLOWED: Record<string, readonly string[]> = {
  protocol: [],
  definition: ["protocol"],
  run: ["protocol"],
  artifacts: ["protocol"],
  validation: ["protocol", "definition"],
  orchestration: ["protocol", "definition", "validation", "run", "artifacts"],
  cli: ["protocol", "orchestration"],
};

/** 层内的禁止方向：能否运行的规则与宿主约定无关。 */
const FORBIDDEN_WITHIN: Record<string, readonly string[]> = {
  "validation/rules": ["validation/conventions"],
};

const SRC = fileURLToPath(new URL("../src/", import.meta.url));

describe("module layering", () => {
  it("keeps dependencies pointing inwards", async () => {
    const violations: string[] = [];
    for (const [layer, allowed] of Object.entries(ALLOWED)) {
      for (const file of await sourceFiles(path.join(SRC, layer))) {
        for (const target of await importedLayers(file)) {
          if (target !== layer && !allowed.includes(target)) {
            violations.push(`${path.relative(SRC, file)} → ${target}`);
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("keeps runnable rules independent of conventions", async () => {
    const violations: string[] = [];
    for (const [dir, forbidden] of Object.entries(FORBIDDEN_WITHIN)) {
      for (const file of await sourceFiles(path.join(SRC, dir))) {
        for (const target of await importedPaths(file)) {
          if (forbidden.some((prefix) => target === prefix || target.startsWith(`${prefix}/`))) {
            violations.push(`${path.relative(SRC, file)} → ${target}`);
          }
        }
      }
    }
    expect(violations).toEqual([]);
  });
});

async function sourceFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? sourceFiles(full) : Promise.resolve([full]);
    }),
  );
  return nested.flat().filter((file) => file.endsWith(".ts"));
}

/** 相对 src/ 的被引入路径（统一为 `/` 分隔）；src/ 之外的引入忽略。 */
async function importedPaths(file: string): Promise<string[]> {
  const source = await readFile(file, "utf8");
  const targets: string[] = [];
  for (const match of source.matchAll(/from\s+"(\.[^"]+)"/g)) {
    const resolved = path.relative(SRC, path.resolve(path.dirname(file), match[1] ?? ""));
    if (resolved && !resolved.startsWith("..")) targets.push(resolved.split(path.sep).join("/"));
  }
  return targets;
}

async function importedLayers(file: string): Promise<string[]> {
  return (await importedPaths(file)).map((target) => (target.split("/")[0] ?? "").replace(/\.js$/, ""));
}
