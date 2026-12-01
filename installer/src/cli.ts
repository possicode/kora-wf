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
  .description("向当前项目或用户根目录增量安装 kora-wf 工作流技能及其工作流定义")
  .version(version)
  .showHelpAfterError("（使用 --help 查看可用命令）")
  .showSuggestionAfterError();

registerInstallCommand(program, {
  sourceRoot: path.join(packageRoot, "assets"),
});

registerBoardCommand(program, {
  staticRoot: path.join(packageRoot, "web"),
});

await program.parseAsync(process.argv);
