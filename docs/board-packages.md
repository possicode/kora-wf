# Board 拆包方案：contract / server / web

> 状态：待确认（2026-12-03，尚未改动代码）
> 基线：`feature/kora-wf_board_jiahaoxia`，工作区干净；实施前先跑一遍 4.0 的基线命令并记录结果。
> 范围：board 前后端的源码组织、构建与发布流程；仓库根改为 pnpm workspace。
> 不变量：接口形状、页面行为、派生规则、发布物内容均不变。
> 关系：本方案取代 `docs/board-design.md` §6 的目录划分与 §7 的 B6，以及 `docs/board-refactor.md` 的 R3；其余设计结论继续有效。

## 0. 摘要

board 现在在物理上分为 `cli/src/board/`（后端）与 `board/`（前端）两处，但这两处的边界并不成立：前端类型引用后端源码，前端构建又直接写入后端所在包。本次把 board 收敛为一个功能纵向切片，内部按运行时拆成三个包，`cli` 退回组装根与唯一发布物的位置。

| 维度 | 现状 | 目标 |
| --- | --- | --- |
| 包管理 | 三个 `package-lock.json`，`npm --prefix` 各管各的 | 根 `pnpm-workspace.yaml` + 单一 `pnpm-lock.yaml` |
| 目录 | `cli/src/board/` + `board/` | `board/contract/` + `board/server/` + `board/web/` |
| 协议 | 定义在服务端文件，前端用一行 `export type *` 转发 | 独立的零依赖 `contract` 包 |
| 依赖 | 前端类型引用 `cli`，后端测试与分层测试在 `cli/test` | 依赖单向：`contract ← server ← cli`、`contract ← web`；pnpm 严格 node_modules 保证依赖必须声明 |
| 构建产物 | `board/` 的 rsbuild 直接写 `cli/web` | `board/web/dist`，由 `cli` 在打包时复制 |
| 打包 | `cli` 的 esbuild 直接打包 `src/board` | `cli` 打包 `board/server` 源码并组装 `board/web` 产物 |
| 端口/通知 | `4173` 与 notify 请求体在 engine、board 各写一份 | 统一放在 `contract`，engine 与 board 共同消费 |

## 1. 现状证据与判据

### 1.1 现状问题

| # | 问题 | 证据 |
| --- | --- | --- |
| P1 | 前端类型反向引用后端源码 | `board/src/contract.ts:4`：`export type * from "../../cli/src/board/contract.ts"` |
| P2 | 前端构建反向写入发布包 | `board/rsbuild.config.ts:19`：`distPath: { root: "../cli/web" }` |
| P3 | 协议没有独立边界，只靠注释约束“只能有类型” | `cli/src/board/contract.ts:1-10` 的说明无法被测试执行 |
| P4 | 后端测试不在后端目录 | `cli/test/board.test.ts`、`cli/test/board-layers.test.ts` 引用 `../src/board/` |
| P5 | 端口常量两处各一份 | `engine/src/cli/notify.ts:8` 与 `cli/src/board/index.ts:14` 都是 `4173` |
| P6 | `cli` 同时承担“发布包”和“board 后端目录”两个角色 | `cli/package.json` 的 `files` 含 `web`，`src/board` 又含完整后端 |

### 1.2 判据

1. **发布边界 = 依赖声明边界。** `@possicode/kora-wf` 是唯一发布物，它依赖什么必须由自己的 manifest 声明；内部包不发布，但要有自己的 manifest 与依赖集合。
2. **运行时边界 = 包边界。** 浏览器、Node 进程、构建工具是三个运行环境，靠三个包各自的 `lib` / `types` 约束，而不是一个包里的两套 tsconfig。
3. **依赖方向单一且无环。** 协议是零依赖内核，适配器向内依赖，组装根只向外组合；任何包都不允许反向依赖发布物。

按这三条，目录不是“前端一个文件夹、后端一个文件夹”，而是“一个功能 + 三个包 + 一个组装根”。

## 2. 目标结构

```text
package.json                       # packageManager + 根脚本
pnpm-workspace.yaml                # packages: engine, cli, board/*
engine/
  src/
    protocol/                      # 领域自身的协议（不变）
    index.ts                       # 只读对外入口
  src/cli/notify.ts                # 改为消费 board/contract 的 notify 常量
cli/                               # @possicode/kora-wf，唯一发布物
  src/
    cli.ts
    commands/board.ts              # 只注册命令、传 staticRoot
    commands/install.ts
    installer.ts
    scope.ts
  scripts/
    prepare-skills.mjs             # 不变
    assemble-web.mjs               # 新增：board/web/dist → cli/web
  esbuild.config.mjs               # 打包 server 源码，external 只留第三方
  web/                             # 组装产物（gitignore）
  dist/                            # 打包产物（gitignore）
  skills/                          # 随包技能（gitignore）
board/                             # board 功能，整体不发布
  contract/
    package.json
    tsconfig.json
    src/
      index.ts                     # ApiResponse、DTO、BoardEvents
      codes.ts                     # GENERAL_RES_CODE、RUN_RES_CODE、ResCodeItem
      protocol.ts                  # BOARD_HOST/PORT/API_PREFIX/NOTIFY_*、BOARD_EVENT、BoardNotifyRequest
  server/
    package.json
    tsconfig.json
    src/
      errors.ts
      workspace.ts
      overview.ts
      index.ts                     # startBoard
      run/{query,read}.ts
      events/event-bus.ts
      api/{app,body,response,routes,sse}.ts
    test/
      board.test.ts
      board-layers.test.ts
  web/
    package.json                   # @possicode/kora-wf-board-web
    tsconfig.json
    rsbuild.config.ts
    public/index.html
    src/                           # React 页面与组件，只依赖 contract
    dist/                          # 构建产物（gitignore）
```

包级依赖图：

```text
contract  ←  engine
contract  ←  server  ←  cli
contract  ←  web
engine    ←  server
```

- `contract` 不依赖任何包。
- `engine` 只从 `contract` 取 notify 的地址、请求体类型与事件常量，不依赖 board 的实现。
- `server` 依赖 `contract` 与 `engine` 的只读入口。
- `web` 只依赖 `contract` 与前端第三方库。
- `cli` 只依赖 `server`（开发期），打包时把它与 engine 一起内联。

## 3. 包规范

### 3.1 `board/contract`

唯一的协议内核，包含三类内容：

| 文件 | 内容 | 约束 |
| --- | --- | --- |
| `index.ts` | `ApiResponse`、`BoardOverview`、`RunDetail`、`BoardEvents` 等线上 DTO | 只允许类型声明，以及对 `codes.ts` / `protocol.ts` 的相对 import 与 re-export |
| `codes.ts` | `GENERAL_RES_CODE`、`RUN_RES_CODE`、`ResCodeItem` | 只有 `as const` 常量与类型 |
| `protocol.ts` | `BOARD_HOST`、`BOARD_PORT`、`BOARD_API_PREFIX`、`BOARD_NOTIFY_ROUTE`、`BOARD_NOTIFY_PATH`、`BOARD_EVENT`、`BoardNotifyRequest` | 只有常量与类型 |

硬约束：

- 不 import 任何外部包，不出现 `node:*`、DOM 全局。
- 不依赖 `engine`、`server`、`web`、`cli` 任何一方；它描述的是线上协议，不是实现。
- 只被 bundler 或 tsx 消费，不假设能被裸 Node 直接执行。

`package.json`：

```json
{
  "name": "@possicode/kora-wf-board-contract",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": { "types": "./src/index.ts", "default": "./src/index.ts" }
  },
  "scripts": {
    "typecheck": "tsc -p tsconfig.json --noEmit"
  },
  "devDependencies": {
    "typescript": "^7.0.2"
  }
}
```

`tsconfig.json` 关键项：`lib: ["ES2023"]`、`types: []`、`moduleResolution: "bundler"`、`allowImportingTsExtensions: true`、`noEmit: true`。`types: []` 是硬约束，保证它不能在浏览器与 Node 之间偷偷引入任一方的全局类型。

### 3.2 `board/server`

文件与分层沿用现有 `cli/src/board`，只把 `contract.ts`、`response-codes.ts` 换成外部包：

```text
base     errors.ts、workspace.ts
domain   overview.ts、run/
events   events/event-bus.ts（进程内事件广播）
api      api/（唯一允许 import hono 的目录）
entry    index.ts（startBoard）
```

`package.json`：

```json
{
  "name": "@possicode/kora-wf-board-server",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "exports": {
    ".": { "types": "./src/index.ts", "default": "./src/index.ts" }
  },
  "dependencies": {
    "@possicode/kora-wf-board-contract": "workspace:*",
    "@possicode/kora-wf-engine": "workspace:*",
    "@hono/node-server": "^2.1.11",
    "hono": "^4.13.23",
    "zod": "^4.6.7"
  },
  "devDependencies": {
    "@types/node": "^26.6.6",
    "tsx": "^4.23.15",
    "typescript": "^7.0.2"
  },
  "scripts": {
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "test": "node --import tsx --test test/*.test.ts"
  }
}
```

`server` 的依赖只允许：`@possicode/kora-wf-board-contract`、`@possicode/kora-wf-engine`、`hono` / `hono/*`、`@hono/node-server` / `@hono/node-server/*`、`zod`、`node:*`。不得 import `web` 或 `cli`。

`board-layers.test.ts` 随代码迁入 `board/server/test/`，规则调整为：

- 层只保留 `base / domain / events / http / entry`，`contract` 不再是被测目录里的层。
- 新增外部 import 白名单，只允许上面列出的包。
- 保留“hono 只能出现在 `api/`”与“相对引用不得逃出 `src/`”两条。
- 内层目录拆成 `api/`（HTTP、SSE）与 `events/`（进程内事件广播），避免 `board/server/src/server/` 这种重复命名，也避免把不依赖 hono 的事件总线塞进传输层。

### 3.3 `board/web`

- 包名 `@possicode/kora-wf-board-web`，`private: true`。
- 只依赖 `@possicode/kora-wf-board-contract` 与现有 React / ReactFlow / dagre 依赖。
- `src/contract.ts` 删除，12 处引用改为 `@possicode/kora-wf-board-contract`。
- `rsbuild.config.ts` 的 `distPath.root` 改为 `"dist"`；dev server 仍是 3000，`/api` 代理到 board 服务。
- 构建产物不再写入 `cli`，由 `cli` 的组装脚本复制。

`tsconfig.json` 保持 DOM 环境与 `types: []`，新增 `paths`：

```json
"paths": {
  "@possicode/kora-wf-board-contract": ["../contract/src/index.ts"]
}
```

### 3.4 `cli`

`cli` 只保留三件事：CLI 命令、安装器、组装与发布。

- `src/commands/board.ts` 从 `@possicode/kora-wf-board-server` 引入 `startBoard` 与 `BOARD_PORT`，不再引用 `../board`。
- `src/cli.ts` 不变，`staticRoot` 仍是 `<packageRoot>/web`。
- `esbuild.config.mjs` 的入口与 external 策略不变，但 external 必须只包含第三方；出现 `@possicode/*` 直接报错。
- `cli/package.json` 的内部包只放 `devDependencies`，因为它们在构建时被内联，运行时不需要安装。

### 3.5 依赖声明规则

| 包 | `dependencies` | `devDependencies` | 是否发布 |
| --- | --- | --- | --- |
| `engine` | contract、commander、yaml、zod | 构建/测试工具 | 否 |
| `contract` | 无 | typescript | 否 |
| `server` | contract、engine、hono、@hono/node-server、zod | tsx、typescript、@types/node | 否 |
| `web` | contract、React 生态 | rsbuild、tailwind、typescript | 否 |
| `cli` | 第三方运行时依赖（hono、zod、yaml、commander、@hono/node-server） | server、构建工具 | 是 |

三条规则：

1. **发布物的 manifest 必须覆盖 `dist` 的所有运行时 bare import。** 内部包一律 bundle，绝不进入 published dependencies。
2. **单一 lockfile。** 所有包在根 `pnpm-lock.yaml` 下解析；包内各自声明依赖，根锁文件记录唯一的解析结果。pnpm 的严格 `node_modules` 不做依赖提升，未声明的 import 在运行与打包时都会失败。
3. **共享版本用 catalog 对齐。** 同一第三方依赖出现在多个包时，在 `pnpm-workspace.yaml` 的 `catalog` 写一次，包内用 `"hono": "catalog:"`；避免两个包声明不同范围导致锁文件里出现两份副本。catalog 需要 pnpm 9.5+，当前锁定的 9.15.9 可用。

### 3.6 模块解析

内部包用 `exports` 指向 TypeScript 源码，不单独产出 `d.ts`：

```json
"exports": {
  ".": { "types": "./src/index.ts", "default": "./src/index.ts" }
}
```

- tsc 侧：各消费包在 `tsconfig.json` 的 `paths` 里显式映射到源码，避免 NodeNext 对 `.ts` exports 的解析差异。
- esbuild 侧：通过 pnpm 的 workspace 链接解析，`.ts` 由 esbuild 直接编译；未声明的依赖不会出现在 `node_modules` 里，构建会直接报错。
- `engine/package.json` 需要新增同样的 `exports`，否则 `server` 无法按包名引用 `@possicode/kora-wf-engine`。

## 4. 迁移步骤

按 4 个提交推进。每个提交结束都必须能通过 typecheck / test / build，避免一次性大改无法定位问题。

### 4.0 基线

```bash
npm --prefix engine run typecheck && npm --prefix engine test
npm --prefix cli run typecheck && npm --prefix cli test
npm --prefix board run typecheck && npm --prefix board run build
npm --prefix cli run build
```

记录通过项与用例数，改造后逐项对照。基线仍用当前的 npm 跑；C1 切到 pnpm 后，后续验收统一用 pnpm 命令。

### 4.1 C1：建立 workspace，完成目录迁移

#### 4.1.1 根 workspace

新建根 `package.json`：

```json
{
  "name": "kora-wf-workspace",
  "private": true,
  "packageManager": "pnpm@9.15.9",
  "engines": { "node": ">=22" },
  "scripts": {
    "typecheck": "pnpm -r --if-present run typecheck",
    "test": "pnpm -r --if-present run test",
    "build": "pnpm --filter @possicode/kora-wf-board-web run build && pnpm --filter @possicode/kora-wf run build"
  }
}
```

新增 `pnpm-workspace.yaml`：

```yaml
packages:
  - engine
  - cli
  - board/*
```

`packageManager` 固定本机版本；换机器时用 `corepack enable` 让 Corepack 按该字段切换，不要依赖全局 pnpm 版本。

C1 阶段 web 仍输出到 `../cli/web`，所以根 `build` 只是顺序执行两个包；C2 再把它换成 `release:build`。

workspace 的范围：

| 是 | 否 |
| --- | --- |
| 根 `package.json` + `pnpm-workspace.yaml` + 单一 `pnpm-lock.yaml` | 不引入 Turborepo / Nx 等编排工具 |
| `engine`、`cli`、`board/contract`、`board/server`、`board/web` 都纳入 workspace | 不新增发布包，`cli` 仍是唯一发布物 |
| 删除 `engine` / `cli` / `board` 各自的 `package-lock.json` | 不改包名（`board/web` 除外，加 `-web` 后缀） |
| 依赖安装改为根目录一次完成 | 不改变运行时产物与发布内容 |

必须用 workspace 的原因：三个新包要互相依赖，并且各自声明自己的依赖。没有 workspace，`board/server` 只能靠相对路径引用 `engine`，而 `hono`、`zod` 仍然从 `cli` 的安装树解析——代码用着没有声明的依赖，包边界就落不了地。pnpm 的严格 `node_modules` 会让未声明的 import 直接失败，正好是这条规则的执行者；npm workspace 默认提升依赖，反而需要额外工具才能查出幽灵依赖。

命令的变化：

| 旧命令 | 新命令 |
| --- | --- |
| `npm --prefix cli ci` | 根目录 `pnpm install --frozen-lockfile` |
| `npm --prefix cli test` | `pnpm --filter @possicode/kora-wf test` |
| `npm --prefix board run dev` | `pnpm --filter @possicode/kora-wf-board-web run dev` |
| `cd cli && npm pack` | `pnpm -C cli pack` |

`pnpm --filter <pkg> run <script>` 与 `pnpm -C <dir> run <script>` 都可以用，但依赖安装与 lockfile 只认根目录。

内部包依赖写 `"workspace:*"`，pnpm 会链接本地 workspace，不访问 registry。

#### 4.1.2 目录迁移

```bash
mkdir -p board/contract/src board/server/test board/web

git mv board/src board/web/src
git mv board/public board/web/public
git mv board/rsbuild.config.ts board/web/
git mv board/tsconfig.json board/web/
git mv board/package.json board/web/

git mv cli/src/board/contract.ts board/contract/src/index.ts
git mv cli/src/board/response-codes.ts board/contract/src/codes.ts
git mv cli/src/board board/server/src

git mv cli/test/board.test.ts board/server/test/
git mv cli/test/board-layers.test.ts board/server/test/
```

迁移后的文件对应关系：

| 原路径 | 新路径 |
| --- | --- |
| `cli/src/board/contract.ts` | `board/contract/src/index.ts` |
| `cli/src/board/response-codes.ts` | `board/contract/src/codes.ts` |
| `cli/src/board/errors.ts` | `board/server/src/errors.ts` |
| `cli/src/board/workspace.ts` | `board/server/src/workspace.ts` |
| `cli/src/board/overview.ts` | `board/server/src/overview.ts` |
| `cli/src/board/index.ts` | `board/server/src/index.ts` |
| `cli/src/board/run/` | `board/server/src/run/` |
| `cli/src/board/server/` | `board/server/src/api/`、`board/server/src/events/` |
| `cli/test/board.test.ts` | `board/server/test/board.test.ts` |
| `cli/test/board-layers.test.ts` | `board/server/test/board-layers.test.ts` |
| `board/src/` | `board/web/src/` |
| `board/public/` | `board/web/public/` |
| `board/rsbuild.config.ts` | `board/web/rsbuild.config.ts` |
| `board/tsconfig.json` | `board/web/tsconfig.json` |
| `board/package.json` | `board/web/package.json` |

#### 4.1.3 包清单

`board/web/package.json`：

- `name` 改为 `@possicode/kora-wf-board-web`。
- `dependencies` 增加 `"@possicode/kora-wf-board-contract": "workspace:*"`。
- `devDependencies` 保持现有 rsbuild / React 类型 / Tailwind。

`cli/package.json`：

```json
"devDependencies": {
  "@possicode/kora-wf-board-server": "workspace:*"
}
```

engine 由 server 的依赖传递提供，cli 不直接依赖它。

同时把 `build:board` 的路径改到新目录，保证 C1 阶段 `prepack` 仍然可用：

```json
"build:board": "pnpm --filter @possicode/kora-wf-board-web run build"
```

`hono`、`@hono/node-server`、`zod`、`yaml`、`commander` 继续留在 `cli.dependencies`，因为 `dist/cli.js` 运行时需要它们。

全部清单与源码就位后，删除 npm 的 lockfile 与安装树，改用 pnpm：

```bash
git rm engine/package-lock.json cli/package-lock.json board/package-lock.json
rm -rf engine/node_modules cli/node_modules board/node_modules board/web/node_modules
pnpm install
```

首次执行前确认 `packageManager` 指到可用版本；如果本机没有 pnpm，先 `corepack enable`。

#### 4.1.4 import 替换

| 原 import | 新 import |
| --- | --- |
| `@engine` | `@possicode/kora-wf-engine` |
| `../contract.ts` / `./contract.ts`（server 内） | `@possicode/kora-wf-board-contract` |
| `../response-codes.ts`（server 内） | `@possicode/kora-wf-board-contract` |
| `../board/index.ts`（`cli/src/commands/board.ts`） | `@possicode/kora-wf-board-server` |
| `./contract.ts` / `../contract.ts`（web 内，12 处） | `@possicode/kora-wf-board-contract` |

`board/contract/src/index.ts` 末尾增加：

```ts
export * from "./codes.ts";
```

文件头注释同步改写：contract 是“协议内核”，允许 `as const` 常量，但仍然不允许任何 import、`node:*` 或 DOM 全局。原注释里“只含类型声明”的约束已经不成立。

#### 4.1.5 tsconfig

- `board/contract/tsconfig.json`：`lib: ["ES2023"]`、`types: []`、`moduleResolution: "bundler"`、`allowImportingTsExtensions: true`、`noEmit: true`，`include: ["src", "test"]`。
- `board/server/tsconfig.json`：`module: "NodeNext"`、`moduleResolution: "NodeNext"`、`types: ["node"]`、`allowImportingTsExtensions: true`、`noEmit: true`，`include: ["src", "test"]`，`paths` 指向 `../contract/src/index.ts` 与 `../../engine/src/index.ts`。
- `board/web/tsconfig.json`：保持 DOM 与 `types: []`，增加 contract 的 `paths`。
- `cli/tsconfig.json`：增加 server、contract、engine 的 `paths`；`include` 只保留 `src` 与 `test`；补 `allowImportingTsExtensions: true`，因为 server 的源码使用 `.ts` 扩展名，会进入 cli 的 typecheck 程序。

`engine/package.json` 增加：

```json
"exports": {
  ".": { "types": "./src/index.ts", "default": "./src/index.ts" }
}
```

#### 4.1.6 验收

```bash
pnpm run typecheck
pnpm test
pnpm --filter @possicode/kora-wf-board-web run build
pnpm --filter @possicode/kora-wf run build
node cli/dist/cli.js board
```

### 4.2 C2：web 拥有产物，cli 负责组装

#### 4.2.1 web 输出到自己的 dist

`board/web/rsbuild.config.ts`：

```ts
output: {
  distPath: { root: "dist" },
  cleanDistPath: true,
  legalComments: "none",
}
```

#### 4.2.2 cli 组装静态资源

新增 `cli/scripts/assemble-web.mjs`：

```js
import { cp, mkdir, rm } from "node:fs/promises";
import path from "node:path";

const cliRoot = path.resolve(import.meta.dirname, "..");
const source = path.resolve(cliRoot, "../board/web/dist");
const target = path.join(cliRoot, "web");

await rm(target, { recursive: true, force: true });
await mkdir(target, { recursive: true });
await cp(source, target, { recursive: true });
```

`cli/package.json` 的 scripts：

```json
"build:web": "pnpm --filter @possicode/kora-wf-board-web run build",
"assemble:web": "node scripts/assemble-web.mjs",
"build:engine": "pnpm --filter @possicode/kora-wf-engine run build",
"build:skills": "node scripts/prepare-skills.mjs",
"release:build": "pnpm run build:web && pnpm run assemble:web && pnpm run build && pnpm run build:engine && pnpm run build:skills",
"prepack": "pnpm run release:build"
```

根 `package.json` 的 `build` 同步改为：

```json
"build": "pnpm --filter @possicode/kora-wf run release:build"
```

同时删除 C1 临时保留的 `build:board`。

#### 4.2.3 防止内部包被 external

`cli/esbuild.config.mjs`：

```js
const external = Object.keys(dependencies);
if (external.some((name) => name.startsWith("@possicode/"))) {
  throw new Error("internal workspace packages must be bundled, not external");
}
```

同时打开 `metafile: true`，构建后校验 `dist/cli.js` 的 external imports 都在 `cli.dependencies` 里。

#### 4.2.4 验收

```bash
pnpm --filter @possicode/kora-wf-board-web run build
test -f board/web/dist/index.html
pnpm --filter @possicode/kora-wf run release:build
pnpm -C cli pack --json
```

`pack --json` 输出的文件列表应只有 `dist`、`skills`、`web`、`README.md`、`LICENSE`。正式发布前再用 `pnpm -C cli publish --dry-run --no-git-checks` 走一遍生命周期。

### 4.3 C3：收敛 engine 与 board 的通知协议

#### 4.3.1 contract 增加协议常量

新增 `board/contract/src/protocol.ts`：

```ts
export const BOARD_HOST = "127.0.0.1";
export const BOARD_PORT = 4173;
export const BOARD_API_PREFIX = "/api";
export const BOARD_NOTIFY_ROUTE = "/notify";
export const BOARD_NOTIFY_PATH = `${BOARD_API_PREFIX}${BOARD_NOTIFY_ROUTE}`;

export const BOARD_EVENT = {
  RUN_CHANGED: "run-changed",
} as const;

export interface BoardNotifyRequest {
  workspace_root: string;
  run_id: string;
}
```

`index.ts` 需要本地 `import { BOARD_EVENT } from "./protocol.ts";` 再 `export * from "./protocol.ts";`，`BoardEvents` 用 `BOARD_EVENT.RUN_CHANGED` 作为计算属性键。

#### 4.3.2 engine 改为消费 contract

- `engine/src/cli/notify.ts` 删除本地 `BOARD_PORT`，改为从 `@possicode/kora-wf-board-contract` 引入 `BOARD_HOST`、`BOARD_PORT`、`BOARD_NOTIFY_PATH` 与 `BoardNotifyRequest`。
- `engine/package.json` 的 `dependencies` 增加 `"@possicode/kora-wf-board-contract": "workspace:*"`。
- `engine/tsconfig.json` 增加 contract 的 `paths`；如果出现 `TS6059`（`rootDir` 不包含 workspace 源码），删除 `rootDir`——engine 是 `noEmit`，该字段没有用途。
- `engine/src/cli/notify.ts` 的注释改为指向 `board/contract/src/protocol.ts`。

修改 manifest 后在根目录执行一次 `pnpm install`，把 engine → contract 的 workspace 链接写入 `pnpm-lock.yaml`。

#### 4.3.3 board 使用同一份常量

- `board/server/src/index.ts`：`BOARD_PORT` 从 contract 引入并 re-export，供 `cli` 使用。
- `board/server/src/api/app.ts`：`app.route(BOARD_API_PREFIX, createApi(...))`。
- `board/server/src/api/routes.ts`：`api.post(BOARD_NOTIFY_ROUTE, ...)`，请求体 schema 用 `BoardNotifyRequest` 约束，`bus.publish(BOARD_EVENT.RUN_CHANGED, ...)`。
- `board/server/src/api/sse.ts`：`FORWARDED` 使用 `BOARD_EVENT.RUN_CHANGED`。
- `board/web/src/api.ts`：`source.addEventListener(BOARD_EVENT.RUN_CHANGED, ...)`；`postJson` 的成功码改用 `GENERAL_RES_CODE.SUCCESS.code`。
- `board/web/rsbuild.config.ts`：代理目标改为 `http://${BOARD_HOST}:${BOARD_PORT}`。

#### 4.3.4 验收

```bash
pnpm run typecheck
pnpm test
pnpm --filter @possicode/kora-wf-board-web run build
git grep -n "4173"
git grep -n '"run-changed"'
```

`4173` 只应出现在 `board/contract/src/protocol.ts` 与文档；`"run-changed"` 只应出现在 `protocol.ts`。

### 4.4 C4：规范门禁、清理与文档

#### 4.4.1 包图门禁

新增根 `scripts/check-package-graph.mjs`，在根 `pnpm test` 的最后执行：

```json
"test": "pnpm -r --if-present run test && node scripts/check-package-graph.mjs"
```

规则：

| 包 | 允许 import |
| --- | --- |
| `contract` | 自身相对路径，无外部包，无 `node:*` |
| `engine` | contract、自身、`node:*`、commander、yaml、zod |
| `server` | contract、engine、`hono*`、`@hono/*`、zod、`node:*` |
| `web` | contract、React 生态、自身 |
| `cli` | server、commander、`node:*`、自身 |

同时检查：

- 任何包不得 import `cli`。
- 禁止深路径 import 别的包（如 `@possicode/kora-wf-board-server/src/...`）。
- `contract` 目录下不得出现 `node:`、`document`、`window`。

#### 4.4.2 `.gitignore`

```text
node_modules/
engine/dist/
cli/dist/
cli/skills/
cli/web/
board/web/dist/
.workflow/
.trae/
coverage/
cli/*.tgz
.agents/skills/kora-wf/scripts/run.mjs
.DS_Store
/.codegraph/
```

#### 4.4.3 文档与注释

- `docs/board-design.md`：更新 §0 的前后端行、§3.2 的类型位置、§6 目录与构建命令、§7 的 B6。
- `docs/board-refactor.md`：顶部增加“目录划分与包管理器已由 `docs/board-packages.md` 取代”的说明；它是历史记录，内部 npm 命令不逐条改写。
- `cli/README.md`：更新安装、构建、开发命令，统一为 pnpm。
- 清除所有 `cli/src/board`、`board/src`、`@engine` 的过时注释。
- `board/web/src/api.ts` 的 `CLIENT_ERROR` 注释改指 `board/contract/src/codes.ts`。
- `board/server/src/index.ts` 的告警文案改为 `pnpm --filter @possicode/kora-wf-board-web run build`；`rsbuild.config.ts` 顶部关于 `BOARD_PORT` 的注释改为指向 `board/contract/src/protocol.ts`。
- `cli/package.json` 的 `prepublishOnly` 改为根门禁：`pnpm -w run typecheck && pnpm -w run test`。

#### 4.4.4 验收

```bash
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm test
pnpm run build
node cli/dist/cli.js board
git grep -n "cli/src/board" -- ':!docs'
```

最后一条应为空。

### 4.5 提交拆分

| 提交 | 内容 | 验收 |
| --- | --- | --- |
| C1 | workspace 根 + 目录迁移 + contract/server/web 三个包 | `pnpm run typecheck && pnpm test`，web build、cli build、启动 board |
| C2 | web 自有 dist + cli 组装 + external 校验 | `release:build`、`pnpm -C cli pack --json` |
| C3 | 端口/notify/SSE 常量收敛到 contract | engine notify 测试、页面 SSE 刷新、`git grep 4173` |
| C4 | 包图门禁 + `.gitignore` + 文档 | 全量验收矩阵 |

## 5. 验收

### 5.1 自动

```bash
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm test
pnpm run build
git grep -n "cli/src/board" -- ':!docs'
pnpm -C cli pack --json
```

### 5.2 手工

1. `node cli/dist/cli.js board` 启动，首页展示工作区、工作流目录与 run 列表。
2. 新建运行：选择工作流、填写参数，生成的 `/kora-wf` 指令包含正确的 `param:` 行。
3. 详情页：流程图分支与回边、节点状态、右侧定义/产物/执行历史均正常。
4. 继续 / 重跑弹窗复制的指令与改造前一致。
5. 执行一次会改变 run 的 engine 命令，页面无需刷新即更新（SSE 生效）。
6. board 未启动时执行 engine 命令，不超过 300ms 返回，不阻塞命令。
7. 发布包解压后只有 `dist/cli.js`、`dist/cli.js.map`、`skills/`、`web/`、`README.md`、`LICENSE`。

### 5.3 断言不变

- `board/server/test/board.test.ts` 的断言一条不改，只允许改 import 路径。
- `docs/board-refactor.md` 第 6 节的接口、错误码、派生、通知、SSE、列表、指令规则全部继续成立。

## 6. 风险与回滚

| 风险 | 表现 | 处理 |
| --- | --- | --- |
| NodeNext 不解析指向 `.ts` 的 exports | `tsc` 报找不到模块 | 用各包 `paths` 兜底；不要为了这个问题把 cli 改成 bundler |
| engine 的 `rootDir` 与 workspace 源码冲突 | `TS6059` | 删除 `rootDir`（engine 为 `noEmit`） |
| esbuild 把内部包当 external | 产物里残留 `import "@possicode/..."` | external 白名单断言 + metafile 校验 |
| `pnpm pack` 把内部包写进发布清单 | `workspace:*` 出现在 `dependencies` | 内部包只放 `devDependencies` 且被打进 bundle；pack 后检查 manifest |
| pnpm 严格 `node_modules` 暴露未声明依赖 | 运行或构建时报找不到模块 | 在对应包的 `package.json` 声明依赖；这是预期门禁，不开 `shamefully-hoist` |
| pnpm 10 拦截构建脚本 | esbuild / `@tailwindcss/oxide` 的 postinstall 未执行 | 执行 `pnpm approve-builds`，或在 `pnpm-workspace.yaml` 写 `onlyBuiltDependencies` |
| Corepack 与实际 pnpm 版本不一致 | 安装行为与锁文件不一致 | 根 `packageManager` 锁定 `pnpm@9.15.9`，换机器先 `corepack enable` |
| 旧 `cli/web` 资源残留 | 页面加载到旧 hash 文件 | `assemble-web.mjs` 先整目录删除再复制 |

回滚：4 个提交彼此独立，按提交逆序 revert 即可恢复到当前结构；没有数据或协议迁移，不需要清理磁盘上的 run。

## 7. 决定与不变量

### 7.1 本方案的决定

| # | 决定 | 理由 |
| --- | --- | --- |
| D1 | `board/` 拆为 `contract` / `server` / `web` | 功能纵向切片，运行时边界即包边界 |
| D2 | `contract` 独立且零依赖 | 协议是唯一被两侧共同消费的模块，必须物理上无法 import 任一侧 |
| D3 | 端口、notify、SSE 事件常量放进 `contract` | 消除 engine 与 board 的重复定义；board 拥有自己的监听地址 |
| D4 | `cli` 只做组装根 | 发布物只负责组合与打包，不承载 board 源码 |
| D5 | web 产物先落到 `board/web/dist`，再由 cli 复制 | 只有发布物可以写发布目录 |
| D6 | 内部包用 `devDependencies` + bundle | 发布清单必须真实反映运行时依赖 |
| D7 | 后端测试与分层测试迁到 `board/server/test` | 测试跟代码走 |
| D8 | 本次不统一测试运行器 | 保持行为与断言不变，runner 统一另立任务 |
| D9 | 包管理器改为 pnpm，内部依赖用 `workspace:*` | pnpm 默认严格 `node_modules`，未声明的依赖会直接失败，正好把“包清单即依赖边界”变成可执行的约束；五个包共用一个 `pnpm-lock.yaml`，共享第三方版本再用 catalog 对齐 |
| D10 | 根 `packageManager` 锁定 `pnpm@9.15.9` | 避免不同机器上的 pnpm 大版本差异改变安装布局与生命周期脚本行为 |

### 7.2 不变量

- HTTP：`POST /api/overview`、`POST /api/run`、`POST /api/notify`、`GET /api/events` 的路径、方法、请求体、响应形状不变。
- 响应：除 SSE 外 HTTP 状态恒为 200，成功码为 0，失败码与文案不变。
- 派生：有效时间线、当前节点、节点状态、visits、产物取最近一次完成，仍以 engine 为准。
- 页面：所有中文文案、状态颜色、布局、交互不变。
- 端口：board 仍固定监听 `127.0.0.1:4173`；engine 上报仍带 `workspace_root`，只广播本工作区。
- 发布：包名、版本、`bin`、`files` 语义不变。

## 8. 后续（不在本方案）

- 统一仓库测试运行器（engine 的 vitest 与 cli/server 的 `node:test`）。
- 由 zod / OpenAPI 生成 contract，替代手写 DTO 与服务端 schema 的类型对齐。
- 若 board 将来独立部署，`board/server` 已经具备独立包边界与 `startBoard({ staticRoot, workspaceRoot })` 入口，`cli` 只是它的一个消费者。
