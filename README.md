# kora-wf

kora-wf 是一个「**agent 执行节点 + engine 调度 + board 观察**」的工作流系统：
在 agent 会话里输入 `/kora-wf`，由 agent 按工作流编排逐个执行节点技能，
engine 负责校验工作流与产物、维护运行时间线，board 提供只读的可视化面板。

三条硬边界：

| 角色 | 做什么 | 不做什么 |
| --- | --- | --- |
| engine | 校验工作流、调度节点、校验产物、维护时间线 | 不执行节点、不理解业务 |
| 节点技能 | 执行单个节点，把产物写入指定目录 | 不推进 run、不调度其他节点 |
| board | 读磁盘、画图、展示状态、复制指令 | 不写文件、不保存状态 |

所有运行状态都在 `<工作目录>/.workflow/runs/<run_id>/`，没有数据库或缓存。

![board 的 run 详情页：左侧流程图显示当前节点与流转关系，右侧展示该节点的定义、输入与重跑入口](docs/images/board-run.png)

## 快速开始

要求 Node.js >= 22.12。

全局安装：

```bash
npm install --global @possicode/kora-wf
cd /path/to/project
kora-wf install      # 安装技能（交互终端会询问 project / user，非交互默认当前项目）
kora-wf lint <workflow.yaml>   # 只读校验工作流定义
kora-wf pack <bundle>          # 把 bundle 目录打包成 zip
kora-wf install --from <bundle.zip>   # 从 zip 校验并安装工作流与技能
kora-wf board        # 启动面板 http://127.0.0.1:4173
```

不全局安装时全部改用 npx，子命令和参数不变：

```bash
cd /path/to/project
npx --package @possicode/kora-wf kora-wf install
npx --package @possicode/kora-wf kora-wf lint <workflow.yaml>
npx --package @possicode/kora-wf kora-wf pack <bundle>
npx --package @possicode/kora-wf kora-wf install --from <bundle.zip>
npx --package @possicode/kora-wf kora-wf board
```

安装完成后，在面板「新建」中填写运行标题、选择工作流、填写参数并复制启动指令，粘贴到支持 `.agents/skills/`
约定的 agent 会话即可开始。面板首页的「工作流」入口列出全部可用工作流，可查看流程图与各节点定义。

`install`、`lint`、`pack` 与 `board` 的完整参数、安装级别（项目级 / 用户级）、bundle 安装行为见
[cli/README.md](cli/README.md)。

## 仓库结构

```text
engine/               @possicode/kora-wf-engine：工作流引擎（不发布）
  src/
    bin.ts            宿主适配，构建为 run.mjs 供 kora-wf 技能调用
    definition/       workflow YAML schema、模板、校验
    run/              run.json、事件、派生、布局、存储
    artifacts/        产物类型与扫描
    orchestration/    调度、输入解析、派发、命令
    protocol/         诊断码、命令与上下文协议
    validation/       校验规则与场景组合
    cli/              命令注册、argv 解析、board 通知
cli/                  @possicode/kora-wf：唯一发布物（npm 包）
  src/                入口 + commands、bundle、install、lint、shared 分目录
  scripts/            技能与前端资源的组装脚本
board/                board 功能（整体不发布）
  contract/           协议内核：DTO、响应码、常量
  server/             Hono 服务端
  web/                React 前端（run 列表与详情、工作流预览、流程图）
.agents/skills/       仓库自用的一套技能
  kora-wf/            驱动技能 + assets/workflows/*.yaml
  kw-*/               除驱动技能外的全部节点技能
docs/
  architecture.md  唯一设计文档
```

## 工作流

工作流定义只从 kora-wf 技能目录的 `assets/workflows/` 读取，每个 YAML 描述一张有向图：
节点、出边、输入模板和产物声明。当前内置 `orchestrate`，通过
`intake（有来源时 ⇄ analyze）→ review → design → generate → validate → install → debug` 把自然语言目标编排成新工作流；
校验通过后先安装供用户试运行调试；调试发现问题按类型回到 design 修改或 intake 重新澄清，再重新生成、
校验、安装；调试通过即结束，已安装的 bundle 就是最终产物。目标审查或调试需求问题回到 intake，
校验失败回到 generate，调试修改最多循环 10 次；编辑工作流时若没有技能变更，也可以不产出技能目录。

- 修改 YAML 只影响新 run，已有 run 读取自己的 `workflow.json` 快照。
- 节点技能必须从
  [kw-orchestrate-generate/assets/node-skill-template.md](.agents/skills/kw-orchestrate-generate/assets/node-skill-template.md) 复制后替换；除
  `kora-wf` 外，技能名必须是 `kw-<workflow全称>-<节点简写>`，整体匹配
  `^kw-[a-z][a-z0-9-]*$`。产物只按名称描述，路径与类型由 YAML 声明。
- 来源材料只来自用户主动提供，可为技能、路径、链接、文件或说明等任意形式，编排不会主动询问或索取。
  intake 记录到这类材料时先进入 `analyze` 固定并只读分析，还原原流程、给出节点拆分建议与质量基线，再回 intake 定稿；
  design 按来源思路重新设计节点，generate 用自己的措辞重写（不复制来源原文），validate 逐条核对基线等价。节点技能自包含并随 bundle 分发，运行时不查找其他技能；详见
  [docs/architecture.md](docs/architecture.md) 的 3.5 节。
- `orchestrate` 产出的 bundle 通过 `kora-wf pack` 打包成 zip，再用 `kora-wf install --from <zip>` 校验并安装（只接受本地 zip 或 http(s) zip 链接）。
- 用户指令只有三种：新起（指定工作流、必填运行标题与可选参数，由面板生成）、继续 run、指定节点重试，均以 `/kora-wf` 开头。

完整协议与设计细节见 [docs/architecture.md](docs/architecture.md)。

## 开发

```bash
pnpm i                                 # 安装根目录依赖
pnpm run pack                          # 构建并打包为 cli/possicode-kora-wf-<version>.tgz
npm i ./cli/possicode-kora-wf-*.tgz -g # 本地全局安装刚打包的 CLI（一次只保留一个 tgz）
```

## License

[MIT](LICENSE)
