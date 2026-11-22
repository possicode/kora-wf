# 工作流分支能力 V1 方案

## 1. 目标

V1 只实现串行条件下的 XOR 分支：

- 一个分支节点完成后只能选择一条 route。
- 未选中 route 的独占子图进入 `skipped`。
- 分支内部可以包含多个节点，最后在汇合节点重新合流。
- 汇合节点可以在 `needs` 中同时依赖分支中途节点和末端节点。
- 不实现并行执行、`join`、循环和失败回退。

## 2. 工作流定义

节点通过 `routes` 声明业务结果及对应的分支入口：

```yaml
nodes:
  - id: review
    skill: webapp-solution-review
    needs: [requirements]
    routes:
      approved: build
      revise: fix_requirements

  - id: build
    skill: webapp-build
    needs: [review]

  - id: fix_requirements
    skill: webapp-revise-requirements
    needs: [review]
```

约束：

- route key 由工作流作者定义，必须匹配 `^[a-z][a-z0-9_-]*$`。
- route key 只在所属节点内唯一，不需要全局枚举。
- 一个 route 只能指向一个目标节点。
- route 目标必须真实存在，并且其 `needs` 必须包含分支源节点。
- 分支源节点的每个直接后继必须至少落入一个 route 子图；完全位于所有分支之外的直接后继非法。
- 汇合节点可以继续直接依赖分支源，只要它同时位于至少一个 route 子图中。
- 同一个节点的不同 route 不能指向同一个目标。
- 禁止通过 route 形成环。

## 3. 节点执行协议

声明了 `routes` 的节点完成时，必须选择一个 route：

```bash
advance <run-id> \
  --node review \
  --revision 5 \
  --status completed \
  --route approved
```

规则：

- `completed` 加合法 `route`：节点完成，并激活对应分支。
- 声明了 `routes` 但未传 `route`：拒绝。
- 未声明 `routes` 但传入 `route`：拒绝。
- route 不存在：拒绝。
- `waiting` 和 `failed` 不接受 `route`。
- `failed` 仍然直接终止整个 run。

`context.yaml` 增加当前节点可选的 route：

```yaml
routes:
  - approved
  - revise
```

节点技能从 `context.yaml` 获取 route 选项，不得在工作流之外维护另一套合法路线清单。

## 4. 状态模型

节点状态增加：

```text
skipped
```

节点状态扩展为：

```text
pending | running | waiting | completed | failed | skipped
```

节点运行状态增加以下可选字段：

```ts
{
  route?: string;
}
```

分支节点完成并选择 `approved` 后，保存如下状态：

```json
{
  "review": {
    "status": "completed",
    "route": "approved"
  },
  "build": {
    "status": "pending"
  },
  "fix_requirements": {
    "status": "skipped"
  }
}
```

定义：

- `route` 只记录在分支源节点上。
- `skipped` 是终态，但不是失败，也不会产生产物。
- 跳过原因不写入 run.json；查询时可由 branch scope、route 和依赖图推导。

## 5. Branch scope

只标记分支入口及其直接后继不足以支持分支内的多节点路径。V1 需要为每个节点计算结构化的 branch scope。

例如：

```text
A -> B
B -- approved --> C -> C1
B -- revise   --> D -> D1
E needs [B, C1, D1]
```

计算出的 scope 为：

```text
C  => { decision: B, route: approved }
C1 => { decision: B, route: approved }
D  => { decision: B, route: revise }
D1 => { decision: B, route: revise }
E  => 无该 decision 的独占 scope
```

基本计算方式：

1. 对分支源 `S` 的每个 route 目标 `T`，计算从 `T` 可达的节点。
2. 一个节点若只从某个 route 目标可达，则继承该 route 的 scope。
3. 一个节点若可从多个同级 route 目标可达，则该节点是汇合节点，不继承这些 route 的独占 scope。
4. 节点可以同时拥有外层和内层分支的多个 scope。

Branch scope 由工作流结构计算，不要求工作流作者额外声明。

节点激活规则：

- scope 中任一 decision 尚未选择 route：等待。
- scope 中任一 decision 选择了其他 route：节点标记为 `skipped`。
- 所有 scope 都命中：节点继续按普通依赖规则判断。
- 没有 scope 的节点按普通 DAG 节点处理。

这一规则保证：未被选中的分支会连同整个独占子图一起跳过，即使子图里的节点还依赖另一个已经完成的公共节点，也不会被错误执行。

## 6. 分支内多节点

分支入口后可以继续包含多个节点：

```text
A -> B
B -- approved --> C -> C1 -> C2
B -- revise   --> D -> D1
```

如果选择 `approved`：

```text
B   completed, route=approved
C   completed 或正在执行
C1  completed 或正在执行
C2  completed 或正在执行
D   skipped
D1  skipped
```

如果选择 `revise`：

```text
B   completed, route=revise
C   skipped
C1  skipped
C2  skipped
D   completed 或正在执行
D1  completed 或正在执行
```

selected 分支按现有 DAG 规则串行执行，未选中分支不执行。

## 7. 汇合边界

`needs` 定义实际汇合边界。Engine 不自动假设汇合节点必须依赖分支末端，也不自动等待分支的全部后代。

### 7.1 依赖分支末端

```yaml
- id: E
  needs: [B, C2, D1]
```

这里必须等待被选中分支的末端节点完成。

### 7.2 依赖分支中途节点

```yaml
- id: E
  needs: [B, C, D]
```

如果 `C` 已选中并完成，`E` 可以在 `C1/C2` 继续之前执行。因为作者只声明了中途节点为汇合边界。

### 7.3 同时依赖中途节点和末端节点

```yaml
- id: E
  needs: [B, C, C2, D, D1]
```

这里 `C` 和 `C2` 是同一已选分支中的多个普通依赖，必须都完成。它们不是“两个替代节点中任意完成一个”。

如果 `C2` 尚未完成，即使 `C` 已完成，`E` 也必须等待 `C2`。

规则总结：

- 已选 route 中、出现在 `E.needs` 里的所有依赖必须为 `completed`。
- 未选 route 中、出现在 `E.needs` 里的所有依赖必须为 `skipped`。
- 没有 branch scope 的普通依赖必须为 `completed`。
- 所有依赖都达到终态并满足上述条件后，`E` 才执行。

## 8. 汇合节点判断算法

对节点 `N`，先处理其自身 branch scope：

```text
任一自身 scope 未命中   => skipped
任一自身 decision 未确定 => waiting
所有自身 scope 均命中    => 进入依赖判断
```

只有当前节点对某个 decision 是汇合节点时，才按该 decision 的 route 构建 branch group。
外层分支祖先只通过当前节点自身的 scope 校验，避免嵌套分支把外层依赖误当成互斥组。

依赖判断分为普通依赖和 branch group：

```text
普通依赖：
  没有相关 branch scope 的 needs

B 的 approved 分支依赖：
  needs 中 scope 为 { decision: B, route: approved } 的节点

B 的 revise 分支依赖：
  needs 中 scope 为 { decision: B, route: revise } 的节点
```

对每个使当前节点成为汇合节点的 branch decision：

1. 分支源必须已经有确定的 route。
2. 已选 route 组内所有已声明依赖必须为 `completed`。
3. 未选 route 组内所有已声明依赖必须为 `skipped`。
4. 已选 route 组内存在未结束节点时，继续等待。
5. 未选 route 组内仍有节点未变为 skipped 时，继续等待其状态传播完成。

普通依赖全部完成后，再结合 branch group 结果决定执行。

伪代码：

```ts
function dependencyState(node, state): "wait" | "skip" | "execute" {
  const plainDependencies = node.needs.filter(hasNoRelevantBranchScope);
  if (!plainDependencies.every(isCompleted)) return "wait";

  const decisions = convergenceDecisionsFor(node);
  for (const decision of decisions) {
    const selectedRoute = state.nodes[decision].route;
    if (!selectedRoute) return "wait";

    const selectedDependencies = dependenciesInRoute(node.needs, decision, selectedRoute);
    if (!selectedDependencies.every(isCompleted)) return "wait";

    const unselectedDependencies = dependenciesOutsideRoute(node.needs, decision, selectedRoute);
    if (!unselectedDependencies.every(isSkipped)) return "wait";
  }

  return "execute";
}
```

如果节点自身的独占 scope 未命中，则在进入该算法前直接标记为 `skipped`。

## 9. 分支组必须有实际激活路径

汇合节点不能只因为某个普通依赖完成就执行，也不能只因为整个 `needs` 中有一个 completed 就执行。

一个 branch decision 要视为 resolved，必须满足：

- 分支源已经完成并记录了 route。
- 已选 route 的已声明依赖路径已经完成。
- 未选 route 的已声明依赖路径已经跳过。

例如：

```yaml
- id: E
  needs: [B, C2, D1, X]
```

即使 `X` 已完成，只要 `B.route=approved` 且 `C2` 尚未完成，`E` 仍必须等待。

如果 `D1` 尚未变为 `skipped`，`E` 也必须等待分支状态传播完成。

## 10. 嵌套分支

分支路径内部可以继续分支：

```text
B -- approved --> C
C -- fast --> C1
C -- full --> C2
```

节点 scope 可以包含多层：

```text
C1 => [
  { decision: B, route: approved },
  { decision: C, route: fast }
]
```

执行条件：

- 外层 `B=approved`。
- 内层 `C=fast`。
- 两层 scope 都命中。

嵌套分支仍按串行方式执行，不允许形成环。

## 11. 输入解析

汇合节点可以引用不同分支的产物：

```yaml
inputs:
  approved_build: ${nodes.C2.outputs.build_report}
  revised_build: ${nodes.D1.outputs.build_report}
```

规则：

- 被跳过节点的精确产物引用解析为 `null`。
- 未跳过但缺少已声明产物，仍视为错误。
- 跳过产物嵌入普通字符串时直接报错，避免生成半截路径。

例如选择 `approved` 后：

```yaml
approved_build: /.../nodes/C2/output/build-report.md
revised_build: null
```

## 12. 业务结果和运行失败

业务分支使用 `completed + route`，运行失败使用 `failed`。

例如验收不通过但验证任务正常完成：

```yaml
- id: verify
  routes:
    passed: finish
    rework: fix_build
```

```bash
advance ... --status completed --route rework
```

以下情况才使用 `failed`：

- 节点无法执行。
- 节点无法写入声明产物。
- 节点发生不可恢复的技术错误。

`failed` 会直接终止整个 run，不自动进入其他分支。

## 13. 重跑规则

- 重跑分支源节点时，清除该节点的 `route`。
- 同时重置所有可能下游节点的节点状态和产物。
- 重新选择 route 后，未选中的 route 子图重新变为 `skipped`。
- 不允许直接重跑当前为 `skipped` 的节点。
- 要在另一条分支上执行，必须重跑对应分支源节点并重新选择 route。
- 重跑已选分支中的节点时，保留未选分支的 `skipped` 状态。
- 重跑汇合节点时，已完成和已跳过的依赖都视为稳定前置状态。

`skipped` 不参与最终失败判断，也不会进入最终产物汇总。

## 14. 配置校验

加载工作流时校验：

1. route key 合法。
2. route 目标节点存在。
3. route 目标的 `needs` 包含分支源。
4. 分支源的每个直接后继至少落在一个 route 子图中。
5. 同一分支源的多个 route 不指向同一个目标。
6. route 不形成环。
7. branch scope 计算后仍可得到确定的拓扑顺序。
8. 汇合节点引用的 branch scope 必须来自已声明的 route。

运行时不满足 route 或依赖状态时，返回明确错误，不自动猜测目标分支。

## 15. 无分支工作流

- 没有 `routes` 的工作流按普通 DAG 执行。
- 普通节点完成时只上报 `status=completed`。
- `skipped` 只由分支决策产生。
- `needs` 的 AND 语义保持不变。
- 普通工作流不需要增加 `join` 配置。

## 16. V1 不支持

- 并行执行多个分支。
- `join: all` 和 `join: any` 配置。
- 一个 route 指向多个节点。
- 条件表达式或自动读取业务产物选择 route。
- 节点失败后自动切换其他分支。
- 返回上游节点或任意循环。
- 运行时动态计算 route 目标。

## 17. 验收用例

1. route 必填、合法性和未知 route 校验。
2. 选择一条 route 后，另一条 route 入口变为 `skipped`。
3. 未选中分支的后续节点全部变为 `skipped`，即使它们还依赖已完成的公共节点。
4. 选中分支的多个节点按 DAG 顺序执行。
5. 只依赖分支中途节点的汇合节点可以在中途执行。
6. 同时依赖中途和末端节点的汇合节点必须等待全部已声明依赖。
7. 未选分支只跳过入口、尚未传播到后续节点时，汇合节点继续等待。
8. 汇合节点不能因为某个普通依赖完成而绕过未完成的选中分支。
9. 嵌套分支只激活完整命中的路径。
10. 跳过分支的产物引用解析为 `null`。
11. 重跑分支源会重置全部分支及下游状态。
12. 直接重跑 skipped 节点被拒绝。
13. 未配置 routes 的工作流按普通 DAG 执行。
