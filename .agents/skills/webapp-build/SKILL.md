---
name: webapp-build
description: 根据已确认的需求和方案，使用固定的 React、Rsbuild、NestJS、TypeORM 与 MySQL 技术栈从 0 到 1 构建 WebApp。
---

# WebApp 落码

根据已确认需求和方案完成 WebApp 实现。方案已通过，不得再次询问是否开始落码；不得修改
已确认的需求和方案。

## 输入与输出

### 输入

- `requirements`：已确认需求，定义实现和验收范围。
- `solution`：已确认方案，定义页面、接口、数据和验收标准。
- `project_dir`：WebApp 项目根目录；相对路径以当前项目根目录为基准。

### 输出

- `build_report`（`build-report.md`，file）：目标目录、命令、结果、已实现功能和遗留限制。

## 固定技术栈

本节是固定技术栈的唯一权威来源，严格遵守，不得替换。

公共工具链：

- Node.js 22.22.3，pnpm 9.15.9；
- 需要前端时放在 `<project_dir>/web`，需要后端时放在 `<project_dir>/server`，端范围以方案为准。

前端：

- React 19.2.8；
- Rsbuild 2.2.0 + Rspack；
- TypeScript 6.0.3，ESM，strict；
- React Router 7.18.2 data router；
- Zustand 5.0.15，并沿用项目自己的 `createStore` wrapper；
- Tailwind CSS 4.3.3；
- UI 使用项目内的 `pcode-ui` 组件体系，不引入 shadcn/ui 或 Radix；
- HTTP 使用项目自己的 fetch `Request` 包装器；
- 当前没有测试框架，质量门禁使用 typecheck、ESLint、Stylelint 和 Rsbuild。

后端：

- NestJS 11.1.9 + Express 5.2.1；
- TypeScript 5.9.3，CommonJS，strict；
- 按 controller/service/entity/dto/vo/spec 组织 feature module，使用 `@src/*` 别名；
- MySQL 8.4 LTS；
- TypeORM 0.3.28；
- class-validator 0.14.3 + class-transformer 0.5.1 做 DTO 校验；
- Passport JWT 0.7.0 + bcrypt 6.0.0 做认证；
- Swagger 11.4.2 生成 API 文档；
- Jest 30.4.2 用于后端测试；
- 后端提供 Dockerfile，并用 Docker Compose 编排 MySQL。

API 响应统一使用 `{ code, message, data }`，后端默认端口 3001，不给 Controller 路由
添加 `/api` 全局前缀。前端业务请求沿用项目的 POST `Request` 包装器。

不得替换为 Next.js、Prisma、SQLite、Drizzle、shadcn/ui 或其他前端框架。

## 构建

按方案确定的端范围实现：需要前端时写入 `<project_dir>/web`，需要后端时写入 `<project_dir>/server`。
不得补造方案未包含的端。新项目必须创建完整可运行的应用，不能只生成占位页面。根据验收
标准实现真实的空数据、加载、错误和响应式状态。目标目录已有内容时，保留无关文件。

不得添加方案之外的功能。不得覆盖与固定技术栈不兼容的非空项目，应直接返回失败。

执行所实现端可用的安装、lint、类型检查、测试和生产构建命令，并修复范围内的错误。写入
`build-report.md`，记录目标目录、执行过的命令、结果、已实现路由/功能和遗留限制。

## 节点结果判定

- `completed`：仅当实际使用的端构建成功且实现范围符合已确认方案。
- `failed`：固定技术栈无法实现方案或项目无法有效构建；`summary` 必须说明原因。
