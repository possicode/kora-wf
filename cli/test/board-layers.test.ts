import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

/**
 * board 的模块依赖方向：每层只能依赖白名单里的层（同 engine/tests/layering.test.ts）。
 * 另外锁一条：`hono` 只能出现在 server 层的运行时 import 里；
 * 类型 import 放行（errors.ts 需要 ContentfulStatusCode）。
 */

const ALLOWED: Record<string, readonly string[]> = {
  contract: [],
  base: ["contract"],
  domain: ["contract", "base"],
  server: ["contract", "base", "domain"],
  entry: ["contract", "base", "domain", "server"],
};

/** 顶层文件 → 层；run/ 与 workflow/ 都是 domain。 */
const FILES: Record<string, string> = {
  "contract.ts": "contract",
  "errors.ts": "base",
  "workspace.ts": "base",
  "event-bus.ts": "server",
  "sse.ts": "server",
  "app.ts": "server",
  "index.ts": "entry",
};

const SRC = fileURLToPath(new URL("../src/board/", import.meta.url));

function layerOf(relative: string): string | null {
  if (relative.startsWith("run/") || relative.startsWith("workflow/")) return "domain";
  return FILES[relative] ?? null;
}

/** 只看 import / export ... from，返回 specifier 与是否 type-only。 */
function importStatements(source: string): Array<{ specifier: string; typeOnly: boolean }> {
  const statements: Array<{ specifier: string; typeOnly: boolean }> = [];
  const lines = source.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const first = (lines[index] ?? "").trim();
    // 只认 import 与 re-export（export { ... } from / export type * from）；
    // `export type X = ...`、`export interface` 等声明没有 from，不能当成 import 扫描。
    if (!/^import\b/.test(first) && !/^export\s+(type\s+)?(\{|\*)/.test(first)) continue;
    let statement = first;
    while (!/\bfrom\s+["']/.test(statement) && index + 1 < lines.length) {
      index += 1;
      statement += ` ${(lines[index] ?? "").trim()}`;
    }
    const from = statement.match(/\bfrom\s+["']([^"']+)["']/);
    if (!from) continue;
    statements.push({
      specifier: from[1] ?? "",
      typeOnly: /^(import|export)\s+type\b/.test(statement),
    });
  }
  return statements;
}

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

describe("board module layering", () => {
  it("keeps dependencies pointing inwards", async () => {
    const violations: string[] = [];
    for (const file of await sourceFiles(SRC)) {
      const relative = path.relative(SRC, file).split(path.sep).join("/");
      const layer = layerOf(relative);
      assert.ok(layer, `unmapped board file: ${relative}`);

      for (const { specifier } of importStatements(await readFile(file, "utf8"))) {
        if (!specifier.startsWith(".")) continue;
        const target = path
          .relative(SRC, path.resolve(path.dirname(file), specifier))
          .split(path.sep)
          .join("/")
          .replace(/\.js$/, "");
        const targetLayer = layerOf(target);
        if (targetLayer === null || targetLayer === layer) continue;
        if (!(ALLOWED[layer] ?? []).includes(targetLayer)) {
          violations.push(`${relative} → ${targetLayer}`);
        }
      }
    }
    assert.deepEqual(violations, []);
  });

  it("confines hono to the server layer", async () => {
    const violations: string[] = [];
    for (const file of await sourceFiles(SRC)) {
      const relative = path.relative(SRC, file).split(path.sep).join("/");
      const layer = layerOf(relative);
      for (const { specifier, typeOnly } of importStatements(await readFile(file, "utf8"))) {
        const isHono = specifier === "hono" || specifier.startsWith("hono/");
        if (isHono && !typeOnly && layer !== "server") {
          violations.push(`${relative} → ${specifier}`);
        }
      }
    }
    assert.deepEqual(violations, []);
  });
});
