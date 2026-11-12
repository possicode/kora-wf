#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import { main } from "./main.js";

const skillRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
process.exitCode = await main(process.argv.slice(2), {
  workspaceRoot: process.cwd(),
  skillRoot,
});
