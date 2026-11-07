---
name: webapp-build
description: 根据已确认的需求和方案，使用固定的 React、Rsbuild、NestJS、TypeORM 与 MySQL 双端技术栈从 0 到 1 构建 WebApp。
---

# WebApp 落码

读取节点 `context.yaml`，并在修改文件前完整阅读需求、方案和固定技术栈。进入本节点
表示方案已经通过，由 engine 触发落码；不要再次询问用户是否开始落码。

## 固定技术栈

严格遵守节点上下文中的 `stack`。基础约束如下：

公共工具链：

- Node.js 22.22.3，pnpm 9.15.9；
- 前端放在 `<target>/web`，后端放在 `<target>/server`。

前端：

- React 19、Rsbuild 2 + Rspack、TypeScript ESM strict；
- React Router 7 data router；
- Zustand 5，并沿用项目自己的 `createStore` wrapper；
- Tailwind CSS 4；
- UI 使用项目内的 `pcode-ui` 组件体系，不引入 shadcn/ui 或 Radix；
- HTTP 使用项目自己的 fetch `Request` 包装器；
- 当前没有测试框架，质量门禁使用 typecheck、ESLint、Stylelint 和 Rsbuild。

后端：

- NestJS 11 + Express 5，TypeScript CommonJS strict；
- 按 controller/service/entity/dto/vo/spec 组织 feature module，使用 `@src/*` 别名；
- TypeORM 0.3 + MySQL 8.4 LTS；
- class-validator + class-transformer 做 DTO 校验；
- Passport JWT + bcrypt 做认证；
- Swagger 生成 API 文档；
- Jest 用于后端测试；
- 后端提供 Dockerfile，并用 Docker Compose 编排 MySQL。

API 响应统一使用 `{ code, message, data }`，后端默认端口 3001，不给 Controller 路由
添加 `/api` 全局前缀。前端业务请求沿用项目的 POST `Request` 包装器。

不得替换为 Next.js、Prisma、SQLite、Drizzle、shadcn/ui 或其他前端框架。如果已确认
方案无法用这套栈实现，返回 `status: "failed"` 并说明具体不兼容点。

## 构建

分别在前端和后端目标目录实现已确认方案。新项目必须创建完整可运行的双端应用，不能
只生成占位页面。根据验收标准实现真实的空数据、加载、错误和响应式状态。目标目录已有
内容时，保留无关文件。

不得添加方案之外的功能。不得覆盖与固定技术栈不兼容的非空项目，应直接返回失败。

执行项目可用的安装、lint、类型检查、测试和生产构建命令，并修复范围内的错误。写入
`build-report.md`，记录执行过的命令、结果、已实现路由/功能和遗留限制。

只有项目构建成功且实现范围符合已确认方案时，才返回 `status: "succeeded"`；否则返回
`status: "failed"` 并给出具体原因。最终 JSON 必须符合 engine 的输出 schema。
