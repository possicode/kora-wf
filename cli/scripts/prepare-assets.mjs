import { cp, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const repositoryRoot = path.resolve(packageRoot, "..");
const assetsRoot = path.join(packageRoot, "assets");

await rm(assetsRoot, { recursive: true, force: true });
await mkdir(assetsRoot, { recursive: true });

await cp(
  path.join(repositoryRoot, ".agents", "skills"),
  path.join(assetsRoot, "skills"),
  { recursive: true },
);

process.stdout.write(`Prepared npm assets at ${assetsRoot}\n`);
