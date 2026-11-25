---
name: webapp-tech-stack
description: WebApp 固定技术栈参考；供方案审查、前端实现和后端实现节点读取，不是可执行工作流节点。
---

# WebApp 固定技术栈

本技能只定义 WebApp 工作流的固定技术栈和工程约束，不执行业务节点。方案审查节点和两个
代码实现节点都必须读取本文件；其他文档不得覆盖这里的版本和技术选型。

## 固定技术栈

严格遵守，不得替换。

公共工具链：

- Node.js 22.22.3，pnpm 9.15.9；
- 前端代码放在 `<project_dir>/web`，后端代码放在 `<project_dir>/server`。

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

## 接口约定

- API 响应统一使用 `{ code, message, data }`；
- 后端默认端口 3001，不给 Controller 路由添加 `/api` 全局前缀；
- 前端业务请求沿用项目的 POST `Request` 包装器。

不得替换为 Next.js、Prisma、SQLite、Drizzle、shadcn/ui 或其他前端框架。
