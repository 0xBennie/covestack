---
name: cove-routing
description: CoveWorker 项目路由与强项调度建议：根据任务形态匹配合适的 Task Lead、9 大预设工牌、CLI 引擎与协作链路（强推荐而非死板约束）。
---

# CoveWorker 智能路由指南（强推荐路径）

CoveWorker 不是把 Agent 锁死在工位上的虚拟办公室，而是一个**按模型强项与上下文成本路由任务的项目管理中枢**。以下是经过验证的强推荐路由模式；中大型任务的评估、契约与波次治理见 `cove-task-orchestrator`。

## 1. 最短跳数判断（省 Token，不层层传话）
接到需求先快速判断体量，优先走**最短合理链路**：
1. **一次性极简小活（`S` 级）**：改几行样式/文案、查单个文件或问题、单轮可完结——**不要**新建 Goal、**不要** `PMO → Task Lead → Subagent` 三层传话，直接完成或调用 1 次专才即刻收口。
2. **独立中小需求（`M` 级 / 支线）**：预计 2~5 轮迭代或纯单端/单领域任务——用 `goal_upsert(track: "side", assignedRoleId: ...)` 开支线，**直接把对应专才设为 Task Lead**，跳过 PMO 中转。
3. **复杂跨模块 / 多阶段需求（`L` 级 / 主线）**：归属已有主线时用 `lead_dispatch(goalId, prompt)` 交由该主线 Task Lead 统筹，并按 `cove-task-orchestrator` 与 `cove-subagents` 协同推进。

## 2. 全局 PMO 分流与 Task Lead 推举
- **归属已有主线任务**：全局 PMO **不要绕过主线负责人直接派 Subagent**，应调用 `lead_dispatch(goalId, prompt)` 交给该主线的 **Task Lead** 统一拆解与派发。
- **独立探索 / 调研 / 排障支线**：非主线当前阻塞项的旁支想法、调研或 Spike，先建 `track: "side"` 支线并指定专才负责；持续盯盘/巡检类使用 `track: "watcher"`。
- **按任务形态推举 Task Lead（`assignedRoleId` 填 `roleId`）**：
  - 纯前端/视觉交互 → `role-frontend`
  - 纯后端/并发/数据库迁移 → `role-backend`
  - 调研/方案对比/资料核查 → `role-researcher`
  - 文案/文档/人话审校 → `role-copywriter`
  - 测试回归与机械守卫 → `role-tester`
  - 跨模块/全局控场 → `role-pmo`
  - 独立盲审/红队把关 → `contextMode: "isolated" | "facts_only"` 派 `role-idea-king` / `role-reviewer` / `role-checker`

## 3. 预设工牌优先原则（`roleSlug` ↔ `roleId` 对照）
1. **调用 `subagent_spawn` 时必须优先匹配 9 个预设工牌 `roleSlug`**（`goal_upsert` 的 `assignedRoleId` / `stageAssignments` 则使用括号内 `roleId`）：
   - `researcher`（`role-researcher`，调研员：源码、技术文档、方案对比）
   - `frontend`（`role-frontend`，前端设计师）、`backend`（`role-backend`，后端大师）
   - `reviewer`（`role-reviewer`，审查官）、`tester`（`role-tester`，测试工程师）
   - `idea-king`（`role-idea-king`，点子王：独立盲审出主意）、`copywriter`（`role-copywriter`，文案高手）
   - `fact-checker`（`role-checker`，核查员：核实路径、数字、引用与边界）、`pmo`（`role-pmo`，项目经理）
2. **仅当预设均不满足时才临时派生**：必须给出具体的专才 `label`（如「SQLite 迁移审计员」+ 最适合的 `engineId`/`model`/`effort`），禁止使用空值或模糊的「临时专家」。

## 4. 删库 / 清空看板等危险动作护栏
- 调用 `goal_delete` 或 `goals_clear` 前，必须先调用 `decision_create` 生成人类拍板决策卡，等用户点击确认拿到 `approved` 的 `decisionId` 后再执行。
