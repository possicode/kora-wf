#!/usr/bin/env node

import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { main } from "./cli/main.ts";
import type { EngineEnv } from "./protocol/commands.ts";

/**
 * 宿主适配层：把 agent skill 宿主的约定翻译成 EngineEnv。engine 内部不认识这些约定。
 *
 * - 构建产物位于 <skills>/kora-wf/scripts/run.mjs，kora-wf 技能目录即其上一级；
 * - 数据根目录为工作目录（process.cwd()）下的 .workflow/，run 存放在 <工作目录>/.workflow/runs/；
 * - 工作流 YAML 只从 kora-wf 技能目录下的 assets/workflows/ 读取；
 * - 节点 skill 只从 kora-wf 的同级技能目录解析：<skill>/SKILL.md 存在即已安装。
 */
const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const skillsRoot = path.dirname(skillRoot);
const workspaceRoot = process.cwd();
const dataDir = path.join(workspaceRoot, ".workflow");

const env: EngineEnv = {
  workspaceRoot,
  dataDir,
  workflowDir: path.join(skillRoot, "assets", "workflows"),
  skillExists: (skill) => existsSync(path.join(skillsRoot, skill, "SKILL.md")),
};

process.exitCode = await main(process.argv.slice(2), env);
