---
name: kw-orchestrate-install
description: 把通过校验的定义与技能打包成 `bundle`，安装到当前 kora-wf 驱动范围并给出试运行启动指令。用于 orchestrate 的安装节点。
---

# 安装工作流供调试

安装后由 debug 带用户试运行，本次的 `bundle` 也是最终分享产物。不直接写技能目录，不重选安装级别。

## 输入与输出

### 输入

- `workflow`：通过校验的定义。
- `skills`：要安装的技能目录；无技能变更时为 `null`。
- `validation`：校验报告，结论须为通过。

### 输出

- `bundle`：含定义、可选 `skills/` 与 `external/<外部技能>/` 的 zip。
- `install_report`：安装范围、目标根目录、dry-run 清单、安装结果、`bundle` 位置、试运行启动指令。

## 执行要求

1. `validation` 不是通过结论时失败。
2. 安装范围取当前 kora-wf 驱动技能所在级别。
3. 组装目录：定义写为 `workflow.yaml`；有技能时放 `skills/`；`skill_dependencies` 的每个外部技能从目标范围 `.agents/skills/<name>` 原样复制到 `external/<name>/`，找不到即失败。
4. 执行 `kora-wf pack <组装目录> --output <bundle>`，再执行 `kora-wf install --from <bundle> --scope <project|user> --dry-run`；`kora-wf` 不在 PATH 时改用 `npx --package @possicode/kora-wf kora-wf`，参数不变。
5. dry-run 只新增，或只替换本 workflow 的定义、`kw-<workflow id>-*` 技能与其外部技能时，直接去掉 `--dry-run` 正式安装；会替换其他内容或有冲突时先请用户确认。失败时保留 zip，原样记录错误。
6. 两种调用方式都不可用时，给出 zip 位置与手动安装命令，用户明确选择手动安装才算完成。
7. 报告写出启动指令：`/kora-wf`、`workflow: <id>`、`title: <运行标题>` 与需要的 `param:` 行；提示宿主未热加载新技能时新开会话。

## 交互

dry-run 会替换其他内容、有冲突，或需选择手动安装时暂停，给出原因与下一步；确认前不正式安装。

## 节点结果判定

- `waiting`：等待确认替换、处理冲突或选择手动安装。
- `completed`：`bundle` 已打包且安装成功，或用户选择手动安装且报告完整。
- `failed`：校验未通过、范围无法解析、组装或打包失败、外部技能缺失、安装失败或用户放弃。
