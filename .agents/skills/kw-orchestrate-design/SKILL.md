---
name: kw-orchestrate-design
description: 把已确认的目标设计成节点图、参数、技能动作和机器契约，并取得用户确认。用于 orchestrate 的设计节点。
---

# 设计工作流编排图

把 `goal` 转成用户可审阅的节点图。本节点只写设计契约：不生成 workflow 定义文件，不创建技能实现。

## 输入与输出

### 输入

- `goal`：intake 已固化的目标说明。
- `workflow_id`：传入已有工作流 id 时读取并修改；未提供时为 `null`，表示新建。

### 输出

- `design`：人读节点表、Mermaid 流转图，以及唯一一个 info string 为 `yaml workflow-design` 的
  代码块。机器契约固定包含 workflow id、description、params、nodes，以及每个节点的 skill、
  skill_action 和完整输入输出与出边。

## 执行要求

1. 只在当前 kora-wf 驱动技能所在级别检查名称冲突，不跨级别回退。每个节点技能都以本 workflow
   的 id 开头：`kw-<workflow全称>-<节点简写>`，`<workflow全称>` 与 workflow id 完全一致，
   `<节点简写>` 是职责的简短英文标识，整体匹配 `^kw-[a-z][a-z0-9-]*$`。`kora-wf`、
   `kw-orchestrate-*`、`kw-node-skill` 是保留名，用户工作流不能使用。
2. 为每个节点标一个 `skill_action`：新建技能用 `create`；修改本 workflow 现有节点技能用
   `update`；节点与其技能都不变时用 `keep`。技能归本 workflow 所有，`update` / `keep` 只能
   指向本 workflow 前缀下的技能，不跨 workflow 复用。节点输入输出变化时用 `update` 并同步
   技能文档。
3. 保证图可运行：入口是第一个节点，所有节点从入口可达且能到终点，必需引用的来源支配消费节点，
   `next` 与 `branch` 互斥，`$end` 只出现在分支目标中。最终以 lint 结果为准。
4. 检查 workflow id 和技能目录是否与目标范围已有内容冲突；冲突时让用户改名，或改为修改已有
   工作流。
5. `workflow_id` 非 `null` 时读取现有定义与技能，只改用户要求的部分，并在设计中标明改动点。
6. 人读节点表、Mermaid 图和机器契约表达同一内容；安装范围不进入契约，由执行节点实时解析。

## 交互

节点表和流转图直接展示。用户用自然语言修改时，同步更新三种表达后再确认；只在职责、输入输出、
分支或名称仍有歧义时提问。

## 节点结果判定

- `waiting`：设计未确认、机器契约与展示内容不一致，或仍有 id / 技能名冲突。
- `completed`：用户明确确认节点、分支和技能动作，且机器契约完整一致。
- `failed`：目标无法形成有明确产物的节点，或用户坚持的结构违反引擎约束且拒绝替代方案。
