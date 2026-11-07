import { cp, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const installerRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const projectRoot = path.resolve(installerRoot, "..");
const assetsRoot = path.join(installerRoot, "assets");

await rm(assetsRoot, { recursive: true, force: true });
await mkdir(assetsRoot, { recursive: true });

await cp(
  path.join(projectRoot, ".agents", "skills"),
  path.join(assetsRoot, "skills"),
  { recursive: true },
);
await cp(
  path.join(projectRoot, "workflows"),
  path.join(assetsRoot, "workflows"),
  { recursive: true },
);

process.stdout.write(`Prepared npm assets at ${assetsRoot}\n`);
