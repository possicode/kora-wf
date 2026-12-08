import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

/**
 * 包图门禁：检查每个包的源码只 import 允许的包，跨包只走包名。
 *
 * 规则与 docs/architecture.md「仓库结构与包边界」一致：
 * - contract 只能有自身相对引用，且目录内不得出现 node:/document/window；
 * - 其余包按各自的白名单引用；
 * - 任何包不得 import 发布物 cli；
 * - 禁止深路径 import 别的包（如 `@possicode/kora-wf-board-server/src/...`）。
 */

const root = path.resolve(import.meta.dirname, "..");

/** 允许的 specifier：精确名，或以 `/` / `:` 结尾的前缀。 */
const PACKAGES = {
  "board/contract": {
    dir: "board/contract/src",
    allowed: [],
  },
  engine: {
    dir: "engine/src",
    allowed: ["@possicode/kora-wf-board-contract", "node:", "commander", "yaml", "zod"],
  },
  "board/server": {
    dir: "board/server/src",
    allowed: [
      "@possicode/kora-wf-board-contract",
      "@possicode/kora-wf-engine",
      "hono",
      "hono/",
      "@hono/",
      "zod",
      "node:",
    ],
  },
  "board/web": {
    dir: "board/web/src",
    allowed: [
      // 包内路径别名（tsconfig paths），与相对 import 等价
      "@src/",
      "@possicode/kora-wf-board-contract",
      "react",
      "react-dom",
      "react-dom/",
      "react-router",
      "react-router/",
      "@xyflow/",
      "@dagrejs/",
    ],
  },
  cli: {
    dir: "cli/src",
    allowed: [
      "@possicode/kora-wf-board-server",
      "@possicode/kora-wf-engine",
      "commander",
      "node:",
    ],
  },
};

/** 已知的内部包名；`@possicode/` 下只允许这些包名，且只能精确引用。 */
const KNOWN_PACKAGES = new Set([
  "@possicode/kora-wf",
  "@possicode/kora-wf-engine",
  "@possicode/kora-wf-board-contract",
  "@possicode/kora-wf-board-server",
  "@possicode/kora-wf-board-web",
]);

const PUBLISHED = "@possicode/kora-wf";

function isAllowed(specifier, allowed) {
  return allowed.some((entry) =>
    entry.endsWith("/") || entry.endsWith(":")
      ? specifier.startsWith(entry)
      : specifier === entry,
  );
}

/** 只看 import / export ... from，返回 specifier。 */
function importSpecifiers(source) {
  const specifiers = [];
  const lines = source.split("\n");
  for (let index = 0; index < lines.length; index += 1) {
    const first = (lines[index] ?? "").trim();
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

async function sourceFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory()
        ? sourceFiles(full)
        : Promise.resolve([full]);
    }),
  );
  return nested.flat().filter((file) => /\.(ts|tsx)$/.test(file));
}

/** 去掉注释后再做 contract 的全局类型检查，避免注释里的说明文字误报。 */
function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const violations = [];

for (const [name, { dir, allowed }] of Object.entries(PACKAGES)) {
  for (const file of await sourceFiles(path.join(root, dir))) {
    const relative = path.relative(root, file).split(path.sep).join("/");
    const source = await readFile(file, "utf8");

    if (name === "board/contract") {
      const code = stripComments(source);
      if (/\bdocument\b/.test(code)) violations.push(`${relative}: contract 不得出现 document`);
      if (/\bwindow\b/.test(code)) violations.push(`${relative}: contract 不得出现 window`);
    }

    for (const specifier of importSpecifiers(source)) {
      if (specifier.startsWith(".")) continue;
      if (specifier === PUBLISHED || specifier.startsWith(`${PUBLISHED}/`)) {
        violations.push(`${relative}: 不允许 import 发布物 ${specifier}`);
        continue;
      }
      if (specifier.startsWith("@possicode/") && !KNOWN_PACKAGES.has(specifier)) {
        violations.push(`${relative}: 禁止深路径 import ${specifier}`);
        continue;
      }
      if (specifier.startsWith("node:") && name === "board/contract") {
        violations.push(`${relative}: contract 不得 import ${specifier}`);
        continue;
      }
      if (!isAllowed(specifier, allowed)) {
        violations.push(`${relative}: ${name} 不允许 import ${specifier}`);
      }
    }
  }
}

if (violations.length > 0) {
  process.stderr.write(`package graph violations:\n${violations.map((item) => `  - ${item}`).join("\n")}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write("package graph ok\n");
}
