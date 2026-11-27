#!/usr/bin/env node

import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { main } from "./cli.js";

const skillRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const dataDir = path.join(os.homedir(), ".kora-wf", "workflow");
process.exitCode = await main(process.argv.slice(2), {
  workspaceRoot: process.cwd(),
  skillRoot,
  dataDir,
});
