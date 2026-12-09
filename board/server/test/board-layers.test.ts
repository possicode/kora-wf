import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";

/**
 * board/server 的模块依赖方向：每层只能依赖白名单里的层（同 engine/tests/layering.test.ts）。
 * 另外锁三条：`hono` 只能出现在 api 层；跨包只能按包名引用；相对引用不得逃出 src。
 */

const ALLOWED: Record<string, readonly string[]> = {
  base: [],
  domain: ["base"],
  events: [],
  api: ["base", "domain", "events"],
  entry: ["base", "domain", "events", "api"],
};

/** 顶层文件 → 层；目录整体归层：run/、workflow/ 是 domain，events/ 是 events，api/ 是 api。 */
const FILES: Record<string, string> = {
  "errors.ts": "base",
  "workspace.ts": "base",
  "overview.ts": "domain",
  "index.ts": "entry",
};

const DIRS: Record<string, string> = {
  "run/": "domain",
  "workflow/": "domain",
  "events/": "events",
  "api/": "api",
};

const SRC = fileURLToPath(new URL("../src/", import.meta.url));

/** 允许的跨包 import：协议、engine 对外入口、api 层的第三方依赖。 */
const ALLOWED_EXTERNAL = [
  "@possicode/kora-wf-board-contract",
  "@possicode/kora-wf-engine",
  "hono",
  "hono/",
  "@hono/node-server",
  "@hono/node-server/",
  "zod",
  "node:",
];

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

function isAllowedExternal(specifier: string): boolean {
  return ALLOWED_EXTERNAL.some((allowed) =>
    allowed.endsWith("/") || allowed.endsWith(":")
      ? specifier.startsWith(allowed)
      : specifier === allowed,
  );
}

describe("board server module layering", () => {
  it("keeps dependencies pointing inwards", async () => {
    const violations: string[] = [];
    for (const file of await sourceFiles(SRC)) {
      const relative = path.relative(SRC, file).split(path.sep).join("/");
      const layer = layerOf(relative);
      if (layer === null) throw new Error(`unmapped board file: ${relative}`);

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
    expect(violations).toEqual([]);
  });

  it("confines hono to the api layer", async () => {
    const violations: string[] = [];
    for (const file of await sourceFiles(SRC)) {
      const relative = path.relative(SRC, file).split(path.sep).join("/");
      const layer = layerOf(relative);
      for (const specifier of importSpecifiers(await readFile(file, "utf8"))) {
        const isHono = specifier === "hono" || specifier.startsWith("hono/");
        if (isHono && layer !== "api") {
          violations.push(`${relative} → ${specifier}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("only reaches other packages through their entry", async () => {
    const violations: string[] = [];
    for (const file of await sourceFiles(SRC)) {
      const relative = path.relative(SRC, file).split(path.sep).join("/");
      for (const specifier of importSpecifiers(await readFile(file, "utf8"))) {
        if (!specifier.startsWith(".")) {
          if (!isAllowedExternal(specifier)) violations.push(`${relative} → ${specifier}`);
          continue;
        }
        // 跨出 src 的相对引用一律不允许，跨包必须走包名。
        const resolved = path.resolve(path.dirname(file), specifier);
        if (path.relative(SRC, resolved).startsWith("..")) {
          violations.push(`${relative} → ${specifier}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
