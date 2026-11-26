---
name: webapp-backend-implementation
description: 根据已确认的需求和方案，用 Express + SQLite 精简实现 WebApp 后端。
---

# WebApp 后端代码实现

只负责 `<project_dir>/server` 后端实现。方案已通过，不得再次询问是否开始落码；不得修改
已确认的需求和方案，也不得实现或改写前端项目。

## 技术栈

精简实现，以能跑起来为准，不加多余的工程规范：

- Node.js + TypeScript + Express，开发时用 `tsx` 直接运行；
- 数据库用 SQLite（`better-sqlite3`），数据文件放在 `server/data/`，启动时自动建表；
- 需要登录时用最简单的方式：登录接口返回 token，中间件校验；
- 不用 NestJS、TypeORM、MySQL、Docker、Swagger、Jest，不强制 controller/service/dto 分层，
  小项目按 `index.ts`、`routes/`、`db.ts` 组织即可；
- 不锁定依赖版本，`npm install` 最新稳定版；确有需要可以引入其他轻量依赖。

接口约定：

- 服务监听 3001 端口，路由统一以 `/api` 开头，前端通过 Vite 代理访问；
- 请求和响应都是 JSON；成功直接返回数据，失败返回对应 HTTP 状态码和 `{ "message": "..." }`。

## 输入与输出

### 输入

- `requirements`：已确认需求，定义业务范围和验收标准。
- `solution`：已确认方案，定义数据、API、权限和实现边界。
- `project_dir`：WebApp 项目根目录；相对路径以当前项目根目录为基准。

### 输出

- `backend_report`（`backend-report.md`，file）：目标目录、API 与数据实现范围、启动命令、
  前端联调约定和遗留限制。

## 执行要求

方案端范围必须为 `backend`；如果方案明确为 `frontend_only`，不得猜测或补造后端，直接返回
失败。按方案实现能实际运行的后端，不能只生成占位代码。

至少完成方案涉及的：

- Express 应用入口、路由、SQLite 建表和数据读写；
- 入参校验、错误状态，以及方案要求的权限或登录；
- 分页或筛选、空数据和边界情况的接口行为。

只写入 `<project_dir>/server`。目标目录已有内容时保留无关文件；不得实现页面或前端逻辑，
也不得用静态假数据替代方案要求的服务端行为。

执行 `npm install` 和启动命令，确认服务能启动，并用 curl 或等价方式验证核心接口，修复范围内
的错误。写入 `backend-report.md`，记录目标目录、已实现 API、数据表、前端调用所需的信息、
执行过的命令、结果和遗留限制。

## 节点结果判定

- `completed`：仅当后端实现范围符合已确认方案，依赖安装成功，服务能启动且核心接口可用。
- `failed`：方案不含后端、无法按方案实现或服务无法启动；`error` 必须说明原因。
