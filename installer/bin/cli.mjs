#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import { Command } from "commander";
import packageJson from "../package.json" with { type: "json" };
import { registerInstallCommand } from "../src/commands/install.mjs";

const packageRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const program = new Command();

program
  .name("possicode-wf")
  .description("向已有项目增量安装 Codex workflow skills 和 workflow 定义")
  .version(packageJson.version)
  .showHelpAfterError("（使用 --help 查看可用命令）")
  .showSuggestionAfterError();

registerInstallCommand(program, {
  sourceRoot: path.join(packageRoot, "assets"),
});

await program.parseAsync(process.argv);
