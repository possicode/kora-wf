import { rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const installerRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

await rm(path.join(installerRoot, "assets"), {
  recursive: true,
  force: true,
});
