# 外部技能适配方案

> 本文记录「将外部技能作为 workflow 节点能力」的设计与落地约束。实现变动同时更新
> [architecture.md](architecture.md)，这里保留方案背景与决策说明。

## 1. 背景与目标

外部技能指按通用 agent skill 约定编写、已在宿主或项目技能目录中安装的技能（如
`antv-g2-chart`、`e2e-selftest-contract`）。它们不遵循 kora-wf 的节点技能契约：

- 技能名不匹配 `^kw-<workflow id>-`，也不归某个 workflow 所有；
- 没有 `## 输入与输出`、`## 节点结果判定` 等章节，不知道 `context.yaml`、`output_directory` 与
  `completed` / `waiting` / `failed` 协议；
- 通常是可复用、可独立升级的共享能力，不应被复制成 workflow 私有技能。

目标：在不修改外部技能正文、不放宽 engine 节点契约的前提下，让 workflow 节点可以调用外部技能，
并让 bundle 可以把依赖带到目标环境。

## 2. 核心设计：适配器节点 + `uses` 外部依赖

职责分离：

- **节点技能（适配器）**仍然是本 workflow 的 `kw-<workflow id>-<节点简写>`，持有节点的
  `inputs` / `outputs`、分支、结果判定与交互，满足现有文档契约，归 workflow 所有；
- **外部技能**是节点依赖的能力，保留原名与原文，通过节点的 `uses` 声明，不参与节点技能命名与
  文档契约检查。

workflow YAML 示例：

```yaml
nodes:
  - id: render-chart
    name: 渲染图表
    skill: kw-report-render-chart
    uses:
      - antv-g2-chart
    inputs:
      data: ${nodes.collect.outputs.data}
    outputs:
      chart:
        path: chart.html
```

约束：

- `uses` 每项匹配 `^[a-z][a-z0-9_-]*$`，同一节点内不重复，且不能等于节点 `skill`；
- `uses` 不能使用保留技能名（驱动技能、`orchestrate` 节点技能与节点模板）；
- `skill` 仍必须匹配 `kw-<workflow id>-*`，文档契约仍按该适配技能检查；适配技能正文必须用反引号
  写出每个 `uses` 名称，确保绑定了声明过的外部技能；
- engine 只校验外部技能是否存在，不读取、不校验外部技能的文档。

## 3. 运行时契约

### 3.1 宿主解析

宿主适配层（`engine/src/bin.ts`）提供 `resolveExternalSkill(name)`，按顺序搜索技能目录：

1. kora-wf 技能的同级技能目录；
2. 当前工作目录 `.agents/skills`；
3. 用户目录 `~/.agents/skills`。

命中条件为 `<目录>/<name>/SKILL.md` 存在。engine 本身不认识这些路径，只接收解析函数。

### 3.2 `context.yaml`

节点派发时把 `uses` 解析为绝对目录路径写入 `external_skills`：

```yaml
node:
  id: render-chart
  skill: kw-report-render-chart
external_skills:
  - name: antv-g2-chart
    path: /abs/path/to/antv-g2-chart
```

- 派发时无法解析某个外部技能：该节点以失败 step 结束，返回 `run_failed`；
- 等待用户回答后重建 context 时仍使用同一解析器；
- 适配技能从 `path` 下读取 `SKILL.md`，以该目录为根使用其中的脚本与引用文件；
- 外部技能产出由适配技能翻译为节点的 `outputs` 与 `completed` / `waiting` / `failed` 判定，
  engine 的产物扫描与恢复逻辑不变。

## 4. 校验规则

| 规则 | 对节点 `skill` | 对外部技能 `uses` |
| --- | --- | --- |
| 命名约定 `skillNamePattern` | 要求 `kw-<workflow id>-*` | 不检查 |
| 保留名 `reservedNames` | 检查 | 检查 |
| 存在性 `skillsExist` | 通过 `skillExists` | 不检查 |
| 外部存在性 `externalSkillsExist` | 不检查 | 通过 `resolveExternalSkill` |
| 文档契约 `skillDocs` | 按模板契约检查 | 不检查；只要求适配技能正文提到外部技能名 |

场景覆盖：

- `start`：检查外部技能存在性（宿主提供解析器时）；
- `lint`：`--target` 根的 `.agents/skills` 下解析外部技能；
- `pack` / bundle 安装：外部技能必须在 bundle 的 `external/` 中，不回退目标环境。

诊断码新增：

- `missing_external_skill`：节点引用的外部技能不可解析；
- `skill_doc_missing_external`：适配技能正文未提及声明的外部技能。

## 5. Bundle 分发与安装

### 5.1 bundle 结构

```text
bundle/
  workflow.yaml
  skills/                    # workflow 自有适配技能（kw-*）
  external/                  # 外部技能快照，原名原样
    antv-g2-chart/
      SKILL.md
```

- `pack` 不读取宿主环境，只打包 bundle 目录内容；
- `external/` 中的技能名必须是合法外部技能名、不是保留名、与 `skills/` 不重名、目录含 `SKILL.md`；
- `workflow.yaml` 中每个 `uses` 必须在 `external/` 中存在对应技能，`external/` 不得有未被引用的技能；
- `pack` 为外部技能计算目录摘要（按相对路径排序，对路径与文件内容做 SHA-256），在 zip 根写入
  `external.lock.json`；没有外部技能时不生成该文件。

`external.lock.json`：

```json
{
  "schema_version": 1,
  "skills": {
    "antv-g2-chart": {
      "digest": "sha256:..."
    }
  }
}
```

### 5.2 安装语义

`kora-wf install --from <zip>` 预检阶段：

| 目标 `.agents/skills/<name>` 现状 | 结果 |
| --- | --- |
| 不存在 | 从 `external/` 安装完整目录 |
| 已存在且摘要一致 | 复用，不写入 |
| 已存在但摘要不一致 | 冲突，退出码 2 零写入；显式 `--update-external` 才替换 |

- 若 zip 含 `external.lock.json`，安装前校验快照摘要与清单一致；
- 外部技能与自有技能、workflow 文件统一在预检全部通过后写入；
- `--dry-run` 展示外部技能的安装 / 复用 / 冲突计划；
- JSON 输出增加 `externalSkills`、`reusedExternalSkills`。

## 6. 编排流程（orchestrate）

- **design**：节点表和机器契约增加 `uses`；设计自审确认外部技能已在目标范围存在且能力满足需求；
  执行规格只写适配层如何调用外部技能与转换输入输出，不复制外部技能正文。
- **generate**：workflow 定义写入 `uses`；仍按模板生成 `create` / `update` 的适配技能，正文以反引号
  引用外部技能；不生成、不修改外部技能目录。
- **validate**：lint 覆盖外部技能存在性；核对 `uses` 与设计一致、适配技能提及全部外部技能；
  不要求草稿目录包含外部技能。
- **publish**：组装 bundle 时按 `uses` 从安装目标范围（`.agents/skills`）复制完整外部技能目录到
  `bundle/external/<name>/`；缺失即失败。`pack` 负责校验与生成摘要清单。

## 7. 不做的事

- 不允许节点直接以外部技能名作为 `skill` 跳过适配器；
- 不把外部技能改名、改写或复制到 `skills/`；
- `pack` 不接受从宿主目录拉取外部技能的参数，不隐式读安装目录；
- 不支持目标预装跳过快照校验的隐式模式。
