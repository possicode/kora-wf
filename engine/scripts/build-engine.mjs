import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const engineRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = path.resolve(engineRoot, "..");

await build({
  entryPoints: [path.join(engineRoot, "src", "cli.ts")],
  bundle: true,
  minify: true,
  platform: "node",
  format: "esm",
  target: "node22",
  outfile: path.join(
    repositoryRoot,
    ".agents",
    "skills",
    "kora-wf",
    "scripts",
    "run.mjs",
  ),
  legalComments: "eof",
  banner: {
    js: [
      'import { createRequire as __createRequire } from "node:module";',
      "const require = __createRequire(import.meta.url);",
    ].join("\n"),
  },
  logLevel: "info",
});
