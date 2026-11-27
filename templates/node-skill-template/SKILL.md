---
name: node-skill-template
description: 创建新的 kora workflow 节点技能时使用的标准骨架；不要直接用于执行业务节点。
---

# 节点技能模板

复制本目录到 `.agents/skills/<skill-id>/`，替换目录名、frontmatter 和正文。目录名、
frontmatter `name` 与 workflow YAML 中该节点的 `skill` 必须完全一致，且只能使用小写字母、
数字和连字符（`^[a-z][a-z0-9-]*$`）；workflow YAML 中该节点的 `id` 也使用同一个名字。
首段必须限定节点职责和边界。

## 输入与输出

### 输入

- `input_name`：输入的业务含义和用途。名称必须与 workflow YAML 中该节点的 `inputs` 键完全一致。

### 输出

- `output_name`（`relative/path`，`file|directory`）：产物必须包含的内容和质量要求。名称必须与
  workflow YAML 中该节点的 `outputs` 键完全一致；路径相对节点产物目录，不得使用 `..` 或绝对路径。

## 执行要求

必须填写业务规则、检查步骤、禁止事项和完成边界。只处理本节点职责，不执行其他节点的工作。
如果 workflow YAML 为节点声明了 `branch`，说明每种业务结果何时完成、产物如何表示，以及
完成时应选择 `context.yaml` 的 `branches` 中的哪个分支键；不要在节点技能中声明分支键的目标节点。
数据依赖无需声明，节点只消费 `context.yaml` 的 `inputs` 已解析好的产物。

## 交互

节点需要用户输入时必须保留，否则删除；删除本节时同步删除 `## 节点结果判定` 中的 `waiting`。
说明触发条件、问题范围和暂停前产物。

## 节点结果判定

- `waiting`：必须等待用户输入的条件和问题。
- `completed`：仅当全部领域条件满足，且声明的产物均已按上方路径和类型落盘。
- `failed`：不可恢复的领域失败或执行失败条件。
