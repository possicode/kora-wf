import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const engineRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const projectRoot = path.resolve(engineRoot, "..");

await build({
  entryPoints: [path.join(engineRoot, "src", "skill-entry.ts")],
  bundle: true,
  minify: true,
  platform: "node",
  format: "esm",
  target: "node22",
  outfile: path.join(
    projectRoot,
    ".agents",
    "skills",
    "workflow",
    "scripts",
    "engine.mjs",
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
