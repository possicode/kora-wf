---
name: webapp-backend-implementation
description: 根据已确认的需求和方案，使用固定的 NestJS、TypeORM 与 MySQL 技术栈实现 WebApp 后端。
---

# WebApp 后端代码实现

只负责 `<project_dir>/server` 后端实现。方案已通过，不得再次询问是否开始落码；不得修改
已确认的需求和方案，也不得实现或改写前端项目。

固定技术栈以 `webapp-tech-stack` 技能的「固定技术栈」和「接口约定」两节为唯一权威来源，
开始实现前读取 `.agents/skills/webapp-tech-stack/SKILL.md`。

## 输入与输出

### 输入

- `requirements`：已确认需求，定义业务范围和验收标准。
- `solution`：已确认方案，定义数据、API、权限和实现边界。
- `project_dir`：WebApp 项目根目录；相对路径以当前项目根目录为基准。

### 输出

- `backend_report`（`backend-report.md`，file）：目标目录、API 与数据实现范围、命令及结果、
  前端联调约定和遗留限制。

## 执行要求

方案端范围必须为 `backend`；如果方案明确为 `frontend_only`，不得猜测或补造后端，直接返回
失败。按方案实现完整可运行的后端，不能只生成占位模块。

至少完成方案涉及的：

- NestJS 应用入口、feature modules、Controller、Service、DTO、VO 和 Swagger 文档；
- MySQL 与 TypeORM 配置、实体、关系、迁移或同步策略，以及 Docker Compose 编排；
- 入参校验、统一响应结构、错误状态、权限和认证；
- 数据生命周期、分页或筛选、空数据和边界情况的接口行为；
- 后端单元测试或接口测试，覆盖方案中的关键业务规则。

只写入 `<project_dir>/server`。目标目录已有内容时，保留无关文件；不得覆盖与固定技术栈
不兼容的非空项目。不得实现页面、路由或前端状态管理，也不得通过静态假数据替代方案要求的
服务端行为。

执行后端可用的安装、lint、类型检查、测试和生产构建命令，并修复范围内的错误。写入
`backend-report.md`，记录目标目录、已实现 API、实体与权限、前端调用所需的信息、执行过的
命令、结果和遗留限制。

## 节点结果判定

- `completed`：仅当后端实现范围符合已确认方案，且实际使用的安装、lint、类型检查、测试和
  生产构建均成功。
- `failed`：方案不含后端、固定技术栈无法实现方案或项目无法有效构建；`error` 必须说明原因。
