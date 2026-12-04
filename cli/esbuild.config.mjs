import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { build } from "esbuild";

/**
 * cli 构建：把 src 打成 dist/cli.js。
 *
 * 用 esbuild 而不是 tsc：board 服务端直接复用 engine 的只读逻辑
 * （`@possicode/kora-wf-engine` 的对外入口），跨包源码无法由 tsc 收进 `rootDir: src` 的 dist 目录。
 *
 * 第三方依赖保持 external：它们都声明在 dependencies 里，运行时由安装树提供。
 * 内部 workspace 包一律 bundle，绝不进入发布清单；出现 `@possicode/*` 直接报错。
 * 构建后按 metafile 校验：产物里的 external import 必须都能在自己的 dependencies 里找到。
 */

const packageRoot = import.meta.dirname;
const { dependencies = {} } = JSON.parse(
  await readFile(path.join(packageRoot, "package.json"), "utf8"),
);

const external = Object.keys(dependencies);
if (external.some((name) => name.startsWith("@possicode/"))) {
  throw new Error("internal workspace packages must be bundled, not external");
}

/** 取 bare import 的包名：`hono/streaming` → `hono`，`@hono/node-server/x` → `@hono/node-server`。 */
function packageNameOf(specifier) {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

// tsc 时代 dist 里是多份文件，先清干净，避免发布包里残留旧产物
await rm(path.join(packageRoot, "dist"), { recursive: true, force: true });

const outfile = path.join(packageRoot, "dist", "cli.js");

const result = await build({
  entryPoints: [path.join(packageRoot, "src", "cli.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external,
  outfile,
  sourcemap: "linked",
  legalComments: "eof",
  metafile: true,
  banner: {
    js: [
      'import { createRequire as __createRequire } from "node:module";',
      "const require = __createRequire(import.meta.url);",
    ].join("\n"),
  },
  logLevel: "info",
});

const outputKey = path.relative(process.cwd(), outfile).split(path.sep).join("/");
const output = result.metafile.outputs[outputKey];
if (!output) throw new Error(`esbuild metafile missing output ${outputKey}`);

const undeclared = [
  ...new Set(
    output.imports
      .filter((item) => item.external)
      .map((item) => packageNameOf(item.path))
      .filter((name) => !name.startsWith("node:"))
      .filter((name) => !(name in dependencies)),
  ),
];
if (undeclared.length > 0) {
  throw new Error(`bundled output imports undeclared packages: ${undeclared.join(", ")}`);
}
