import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

/**
 * board 的模块依赖方向：每层只能依赖白名单里的层（同 engine/tests/layering.test.ts）。
 * 另外锁一条：`hono` 只能出现在 server 层。
 */

const ALLOWED: Record<string, readonly string[]> = {
  contract: [],
  base: ["contract"],
  domain: ["contract", "base"],
  server: ["contract", "base", "domain"],
  entry: ["contract", "base", "domain", "server"],
};

/** 顶层文件 → 层；目录整体归层：run/、workflow/ 是 domain，server/ 是 server。 */
const FILES: Record<string, string> = {
  "contract.ts": "contract",
  "errors.ts": "base",
  "response-codes.ts": "base",
  "workspace.ts": "base",
  "overview.ts": "domain",
  "index.ts": "entry",
};

const DIRS: Record<string, string> = {
  "run/": "domain",
  "server/": "server",
};

const SRC = fileURLToPath(new URL("../src/board/", import.meta.url));

/** board 唯一的跨包入口：engine 的对外入口，对应 tsconfig paths 里的 @engine。 */
const ENGINE_ENTRY = path.resolve(SRC, "../../../engine/src/index.ts");
const ENGINE_ENTRY_ALIAS = "@engine";

function layerOf(relative: string): string | null {
  for (const [dir, layer] of Object.entries(DIRS)) {
    if (relative.startsWith(dir)) return layer;
  }
  return FILES[relative] ?? FILES[`${relative}.ts`] ?? null;
}

/** 只看 import / export ... from，返回 specifier。 */
function importSpecifiers(source: string): string[] {
  const specifiers: string[] = [];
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
    if (from?.[1]) specifiers.push(from[1]);
  }
  return specifiers;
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

      for (const specifier of importSpecifiers(await readFile(file, "utf8"))) {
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
      for (const specifier of importSpecifiers(await readFile(file, "utf8"))) {
        const isHono = specifier === "hono" || specifier.startsWith("hono/");
        if (isHono && layer !== "server") {
          violations.push(`${relative} → ${specifier}`);
        }
      }
    }
    assert.deepEqual(violations, []);
  });

  it("reaches engine only through its entry", async () => {
    const violations: string[] = [];
    for (const file of await sourceFiles(SRC)) {
      const relative = path.relative(SRC, file).split(path.sep).join("/");
      for (const specifier of importSpecifiers(await readFile(file, "utf8"))) {
        // 入口别名之外，不允许用别名触达 engine 内部结构。
        if (specifier.startsWith(`${ENGINE_ENTRY_ALIAS}/`)) {
          violations.push(`${relative} → ${specifier}`);
          continue;
        }
        if (specifier === ENGINE_ENTRY_ALIAS) continue;
        if (!specifier.startsWith(".")) continue;
        const resolved = path.resolve(path.dirname(file), specifier);
        // 跨出 board 目录的相对引用只允许指向 engine/src/index.ts
        if (path.relative(SRC, resolved).startsWith("..") && resolved !== ENGINE_ENTRY) {
          violations.push(`${relative} → ${specifier}`);
        }
      }
    }
    assert.deepEqual(violations, []);
  });
});
