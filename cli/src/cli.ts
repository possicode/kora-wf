#!/usr/bin/env node

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Command } from "commander";
import { registerInstallCommand } from "./commands/install.js";
import { registerBoardCommand } from "./commands/board.js";

const packageRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const { version } = JSON.parse(
  readFileSync(path.join(packageRoot, "package.json"), "utf8"),
) as { version: string };

const program = new Command();

program
  .name("kora-wf")
  .description("kora-wf 命令行工具：安装工作流技能、启动工作流面板")
  .version(version)
  .showHelpAfterError("（使用 --help 查看可用命令）")
  .showSuggestionAfterError();

registerInstallCommand(program, {
  sourceRoot: path.join(packageRoot, "skills"),
});

registerBoardCommand(program, {
  staticRoot: path.join(packageRoot, "web"),
});

await program.parseAsync(process.argv);
