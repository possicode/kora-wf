import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { build } from "esbuild";

/**
 * cli 构建：把 src 打成 dist/cli.js。
 *
 * 用 esbuild 而不是 tsc：board 服务端直接复用 engine 的只读逻辑
 * （`engine/src/index.ts`），跨包源码无法由 tsc 收进 `rootDir: src` 的 dist 目录。
 *
 * 第三方依赖保持 external：它们都声明在 dependencies 里，运行时由安装树提供。
 * 这样产物只含本仓库的代码，新增依赖也不需要改这里，不会被静默打进产物。
 */

const packageRoot = import.meta.dirname;
const { dependencies = {} } = JSON.parse(
  await readFile(path.join(packageRoot, "package.json"), "utf8"),
);

// tsc 时代 dist 里是多份文件，先清干净，避免发布包里残留旧产物
await rm(path.join(packageRoot, "dist"), { recursive: true, force: true });

await build({
  entryPoints: [path.join(packageRoot, "src", "cli.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external: Object.keys(dependencies),
  outfile: path.join(packageRoot, "dist", "cli.js"),
  sourcemap: "linked",
  legalComments: "eof",
  banner: {
    js: [
      'import { createRequire as __createRequire } from "node:module";',
      "const require = __createRequire(import.meta.url);",
    ].join("\n"),
  },
  logLevel: "info",
});
