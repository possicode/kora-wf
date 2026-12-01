#!/usr/bin/env node

import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { main } from "./cli/main.js";
import type { EngineEnv } from "./protocol/commands.js";

/**
 * 宿主适配层：把 agent skill 宿主的约定翻译成 EngineEnv。engine 内部不认识这些约定。
 *
 * - 构建产物位于 <skills>/kora-wf/scripts/run.mjs，kora-wf 技能目录即其上一级；
 * - 数据根目录默认 ~/.kora-wf，可用 KORA_WF_HOME 覆盖；
 * - 工作流查找顺序：项目 → 用户 → 内置示例；
 * - 节点 skill 存在 = 同级技能目录下有 <skill>/SKILL.md。
 */
const skillRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const skillsRoot = path.dirname(skillRoot);
const workspaceRoot = process.cwd();
const dataDir = process.env.KORA_WF_HOME ?? path.join(os.homedir(), ".kora-wf");

const env: EngineEnv = {
  workspaceRoot,
  dataDir,
  workflowDirs: [
    path.join(workspaceRoot, ".kora-wf", "workflows"),
    path.join(dataDir, "workflows"),
    path.join(skillRoot, "workflows"),
  ],
  skillExists: (skill) => existsSync(path.join(skillsRoot, skill, "SKILL.md")),
};

process.exitCode = await main(process.argv.slice(2), env);
