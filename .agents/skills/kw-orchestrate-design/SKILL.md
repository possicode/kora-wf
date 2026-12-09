---
name: kw-orchestrate-design
description: 把已确认的工作流目标设计成节点图、参数、技能动作和机器可读契约，并取得用户确认。
---

# 设计工作流编排图

把 `goal` 转成用户可审阅的节点图，并在完成前取得确认。本节点只写设计契约，不生成可执行的
workflow 定义文件，不创建技能实现。

## 输入与输出

### 输入

- `goal`：intake 已固化的目标说明。
- `workflow_id`：传入已有工作流 id 时读取并修改；未提供时为 `null`，表示新建。

### 输出

- `design`：包含人读节点表、Mermaid 流转图和唯一一个 info string 为 `yaml workflow-design`
  的代码块。机器契约固定包含 workflow id、description、params、nodes，以及每个节点的
  skill、skill_action 和完整输入输出/出边信息。

## 执行要求

1. 仅从当前 kora-wf 驱动技能所在范围的目标根目录列出可复用节点技能。除驱动技能外，技能名
   必须是 `kw-<workflow全称>-<节点简写>`：`<workflow全称>` 与设计中的 workflow id 完全一致，
   不截断、不缩写；`<节点简写>` 是该节点职责的简短英文标识。整体匹配
   `^kw-[a-z][a-z0-9-]*$`；排除内置编排技能 kw-orchestrate-intake、kw-orchestrate-design、
   kw-orchestrate-generate、kw-orchestrate-validate、kw-orchestrate-publish 和 kw-node-skill。
   不做跨项目级与用户级回退。
2. 对每个节点标记 `skill_action`：`reuse`、`create` 或 `update`。能复用时优先复用；只有
   修改现有节点技能内容时才用 `update`。
3. workflow id `orchestrate` 和驱动技能名 `kora-wf` 保留给内置包。其余新建或修改技能一律
   使用 `kw-<workflow全称>-<节点简写>`，匹配 `^kw-[a-z][a-z0-9-]*$`，不能使用上面列出的内置
   编排技能名。
4. 检查 workflow id 与目标范围已有定义的冲突，检查 `create` 技能名的目录冲突。发现冲突时
   让用户改名，或对已有工作流使用 edit。
5. 保证入口是第一个节点、所有节点从入口可达且能到达终点、必需引用的来源支配消费节点、
   `next` 与 `branch` 互斥，并且 `$end` 只出现在分支目标中。
6. `workflow_id` 非 `null` 时读取现有定义与技能，只改用户要求的部分，其余保持不变，并在
   设计中标明改动点。
7. 人读节点表、Mermaid 图和机器契约必须表达同一内容。安装范围不进入设计契约，由每个执行
   节点从当前 kora-wf 驱动技能实时解析。

## 交互

节点表与流转图直接展示给用户。用户自然语言修改时，同时更新所有设计表达后再次确认。只需在
职责、输入输出、分支或名称仍存在歧义时提问。

## 节点结果判定

- `waiting`：设计尚未确认、机器契约与展示内容不一致，或仍有 id / 技能名冲突。
- `completed`：用户明确确认节点、分支和技能动作，且机器契约完整一致。
- `failed`：目标无法形成有明确产物的节点，或用户坚持的结构违反引擎约束且拒绝替代方案。
