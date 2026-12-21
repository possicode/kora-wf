---
name: kw-orchestrate-publish
description: 把已校验的 workflow 与节点技能组装成 bundle 并打包成 zip，展示 dry-run 清单并安装到当前 kora-wf 驱动范围。用于 orchestrate 的发布节点。
---

# 打包并安装工作流

把已校验产物组装成 bundle，用 `kora-wf pack` 打包成 zip，经用户确认后用
`kora-wf install --from <zip>` 落位。安装只接受 zip，不认目录；本节点不直接写技能目录，也不重新
选择安装级别。

CLI 先探测 `kora-wf` 命令：不在 PATH 中时，下文所有命令改用
`npx --package @possicode/kora-wf kora-wf <子命令>`，子命令和参数不变。

## 输入与输出

### 输入

- `design`：用户确认的设计契约，含 workflow 与技能动作。
- `workflow`：已通过校验的工作流定义。
- `skills`：要安装的技能目录；没有技能变更时为 `null`。
- `validation`：校验报告，用于确认发布内容已经通过。

### 输出

- `bundle`：可分享的 zip bundle，含 workflow 定义、可选适配技能目录，以及 `skill_dependencies` 声明的外部技能快照
  `external/<name>/`。
- `install_report`：当前安装范围、目标根目录、dry-run 清单、最终新增或替换结果、启动指令，以及
  手动安装回退信息。

## 执行要求

1. 从当前 kora-wf 驱动技能实时解析安装范围与目标根目录；设计契约不保存范围，也不让用户重选。
2. 在本节点输出目录组装待打包的 bundle：workflow 定义写成 `workflow.yaml`；技能目录为空时不建
   `skills/`，每个技能目录完整并含 SKILL.md。读取定义中所有节点的 `skill_dependencies`，逐个在安装目标范围的
   `.agents/skills/<name>` 查找外部技能目录；把完整目录原样复制到 `bundle/external/<name>/`，不改内容、
   不改名、不放进 `skills/`。任一外部技能找不到时失败并说明名称与查找路径，不跳过、不自己补写。
   `kora-wf pack` 负责校验包结构，不再传额外参数。
3. 执行 `kora-wf pack <组装目录> --output <bundle>` 产出 zip 产物。不要跳过打包，也不要让用户
   直接装组装目录。
4. 先执行 `kora-wf install --from <bundle> --scope <project|user> --dry-run`，`--scope` 与解析到
   的范围一致；展示目标、新增、覆盖、替换和冲突。有冲突时不正式安装，暂停等用户处理。
5. 用户确认且 dry-run 无冲突后，去掉 `--dry-run` 执行正式安装；失败时保留 zip，原样记录错误。
6. 全局命令与 npx 都不可用时，给出 zip 位置和包含两种调用方式的完整手动安装命令，用户明确选择
   手动安装后才算完成。
7. 成功后给出启动指令：`/kora-wf`、`workflow: <id>` 和每个需要填写的 `param:` 行。宿主未热加载
   新技能时，提示用户新开一轮会话再执行。

## 交互

dry-run 出现冲突、安装目标缺少 kora-wf，或用户要选择手动安装时暂停，给出精确原因和可执行的
下一步；用户确认前不正式安装。

## 节点结果判定

- `waiting`：需要确认安装清单、处理冲突、安装目标缺少 kora-wf，或用户要选择手动安装。
- `completed`：安装成功，或用户明确选择手动安装且报告已完整记录；`skill_dependencies` 声明的外部技能都已进入
  bundle 的 `external/` 并随安装落位。
- `failed`：无法解析驱动范围、bundle 无法组装或打包、外部技能缺失、安装失败、冲突未解决或用户放弃。
