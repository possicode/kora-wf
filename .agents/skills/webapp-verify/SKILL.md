---
name: webapp-verify
description: 根据已确认需求和验收标准验证已构建的 WebApp，给出有测试证据的通过或失败结论，不修改应用代码。
---

# WebApp 验收

根据已确认需求和验收标准验证 WebApp。不得修改应用代码和需求。

## 输入与输出

### 输入

- `requirements`：已确认需求，定义验收标准和测试范围。
- `solution`：已确认方案，定义实现范围和行为约束。
- `frontend_report`：前端实现范围、前后端集成情况、命令结果和已知限制。
- `project_dir`：WebApp 项目根目录和实际实现；相对路径以当前项目根目录为基准。

### 输出

- `verification`（`verification.md`，file）：逐项验收证据表、执行过的命令和最终结论。

## 验收

检查实现，并执行相关的类型检查、测试和生产构建。方案端范围为 `backend` 时，后端和前端
都必须验收；端范围为 `frontend_only` 时，不要求存在后端实现。将每条必需需求和验收标准
映射为以下一种状态：

- `PASS`：实现、测试、构建结果或可复现检查能够证明满足要求；
- `FAIL`：要求被违背、缺失、损坏或行为不正确；
- `UNVERIFIED`：证据不足。

写入 `verification.md`，包含简洁的证据表和已执行命令。优先说明逻辑和行为问题，其次
才是视觉细节。

## 节点结果判定

- `completed`：仅当所有必需验收标准均为 `PASS`。
- `failed`：任一必需标准为 `FAIL` 或 `UNVERIFIED`；`error` 必须列出主要不符合项。
