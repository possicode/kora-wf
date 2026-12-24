---
name: kw-orchestrate-generate
description: 按已确认的 `design` 生成 workflow 定义与 `create` / `update` 节点技能；返工时在上一轮产物上只改需要改的部分。用于 orchestrate 的生成节点。
---

# 生成工作流定义与节点技能

严格照 `design` 落地，不改设计：设计矛盾时失败，不自行增删节点或改分支。

## 输入与输出

### 输入

- `goal`：用于理解执行规格背后的意图。
- `design`：已确认的节点表、执行规格与机器契约。
- `source_analysis`：设计吸收的来源材料固定内容或快照与分析报告；未吸收来源时为 `null`。
- `workflow_id`：非 `null` 为修改已有工作流。
- `validation`：上一轮校验报告。首轮为 `null`。
- `debug_report`：调试报告，用于理解 design 改动点，不替代设计。未调试时为 `null`。
- `previous_workflow`：上一轮定义，返工时作为底稿。首轮为 `null`。
- `previous_skills`：上一轮技能目录，返工时作为底稿。首轮或无技能变更时为 `null`。

### 输出

- `workflow`：与机器契约一一对应的完整定义。
- `skills`：所有 `create` / `update` 节点的完整技能目录；没有这类节点时不产出。

## 执行要求

1. 首轮全量生成。返工时以 `previous_workflow`、`previous_skills` 为底稿：先按最新 `design`（含改动点）改，再修 `validation` 中仍成立的问题；未涉及部分逐字保留，输出仍是完整定义与目录。
2. 每个技能从本技能目录的 `assets/node-skill-template.md` 复制，再替换 frontmatter 和正文；模板缺失即失败。目录名、frontmatter `name`、定义中的 `skill` 一致。`keep` 节点不产出技能。
3. 执行规格逐条落地：职责写首段；关键步骤写进 `## 执行要求`；每个分支键一条写进 `## 节点结果判定`；交互为「无」时删掉 `## 交互` 与 `waiting`；工具写出探测方式与具体命令；阈值、清单、格式原样保留。
4. 技能正文按模板中的「写法要求」写，交付前逐个技能自查篇幅预算；超出就先删解释、常识与重复，不删阈值、清单与格式。
5. 可选输入写明何时为 `null`，可选产物写明何时不产出。
6. `source_analysis` 非 `null` 时只从固定内容或快照取设计指定材料，把需要的说明、脚本和资料写入目标节点技能；修正移动后的相对引用，保留许可证与署名，删去不用的内容。
7. 吸收后的技能不得在运行时读取原始路径或链接、`source_analysis` 或其他技能；环境工具按设计提供探测与缺失处理。
8. 不创建或修改 `kora-wf` 与 `kw-orchestrate-*` 技能，workflow id 不能是 `orchestrate`；`create` 的目录不能与目标范围已有目录冲突。

## 交互

只在某节点执行规格缺少影响行为的信息、且无法从 `design` 与 `goal` 判断时提问，每个节点最多一次。提问前先保存已完成的部分。

## 节点结果判定

- `waiting`：某节点执行规格缺少影响行为或输入输出的信息。
- `completed`：定义与契约一致，每个 `create` / `update` 节点技能完整、自包含且执行规格全部落地。
- `failed`：设计自相矛盾、问题根因在设计、用户拒绝补齐信息、模板或设计指定的来源材料缺失。
