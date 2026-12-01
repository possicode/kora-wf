---
name: webapp-frontend-implementation
description: 根据已确认的需求和方案，用 Vite + React + TypeScript 精简实现 WebApp 前端，并接入已有后端。
---

# WebApp 前端代码实现

只负责 `<project_dir>/web` 前端实现。方案已通过，不得再次询问是否开始落码；不得修改已
确认的需求和方案，也不得实现或改写后端项目。

## 技术栈

精简实现，以能跑起来为准，不加多余的工程规范：

- Vite + React + TypeScript，用 Vite 的 `react-ts` 模板初始化；
- 多页面用 `react-router-dom`；状态用 React 自带的 `useState`/`useContext`；
- 请求直接用原生 `fetch`；样式直接写 CSS，不加 UI 组件库；
- 不用 Rsbuild、Zustand、Tailwind、pcode-ui，不配置 ESLint/Stylelint/Prettier，不写测试；
- 不锁定依赖版本，`npm install` 最新稳定版；确有需要可以引入其他轻量依赖。

联调约定：

- `vite.config.ts` 里把 `/api` 代理到 `http://localhost:3001`，前端统一请求 `/api/...`；
- 接口失败按 HTTP 状态码和响应里的 `message` 处理；
- 端范围为 `frontend_only` 时没有后端，需要保留的数据用 `localStorage`。

## 输入与输出

### 输入

- `requirements`：已确认需求，定义业务范围和验收标准。
- `solution`：已确认方案，定义页面、路由、交互和后端接口约定。
- `project_dir`：WebApp 项目根目录；相对路径以当前项目根目录为基准。
- `verification`：上一轮验收报告；首次实现时为空，验收要求返工时列出未通过项。

### 输出

- `frontend_report`：目标目录、已实现页面与路由、前后端集成、命令及结果和遗留限制；
  返工轮次还要逐项说明对上一轮未通过项的处理。

## 执行要求

从方案读取端范围。端范围为 `backend` 时，先检查 `<project_dir>/server` 是否已经由上游后端
节点实现；按方案中的 API 约定完成真实联调，不得复制后端逻辑到前端或用假数据绕过接口。后端
缺失、接口不兼容或无法启动时返回失败，不得补写后端。端范围为 `frontend_only` 时，不得创建
或修改 `server`。

按方案实现能实际运行的前端，不能只生成占位页面。至少完成方案涉及的：

- React 应用入口、路由、页面和主要用户流程；
- 真实数据接入（接口或 `localStorage`），以及加载、空数据、错误和表单校验状态；
- 页面文案和方案要求的交互反馈。

只写入 `<project_dir>/web`。目标目录已有内容时保留无关文件；不得添加方案之外的功能，也不得
把后端接口改写成浏览器内持久化实现。

`verification` 非空时是返工轮次：在现有代码上逐项修复其中的 `FAIL` 和 `UNVERIFIED` 项，
不重写已通过的部分。未通过项的原因在后端、需求或方案时不得在前端绕过，直接返回失败。

执行 `npm install` 和 `npm run build`，修复范围内的错误。写入 `frontend_report`，记录目标
目录、路由与页面、调用的后端接口、前后端集成验证、执行过的命令、结果和遗留限制。

## 节点结果判定

- `completed`：仅当前端实现范围符合已确认方案；端范围为 `backend` 时已对接上游后端；依赖
  安装成功且 `npm run build` 通过。
- `failed`：方案与端范围不一致、后端未就绪或接口不兼容、无法按方案实现、返工项不属于前端
  范围，或构建失败；`error` 必须说明原因。
