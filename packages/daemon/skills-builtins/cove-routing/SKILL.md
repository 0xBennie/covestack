---
name: cove-routing
description: CoveWorker 项目路由与强项调度建议：根据任务形态匹配合适的 Task Lead、CLI 引擎与协作链路（强推荐而非死板约束）。
---

# CoveWorker 智能路由指南（强推荐路径）

CoveWorker 不是把 Agent 锁死在工位上的虚拟办公室，而是一个**按模型强项与上下文成本路由任务的项目管理中枢**。以下是经过验证的强推荐路由模式；遇到特殊场景时，允许并鼓励你灵活调整。

## 1. 任务复杂度与最短跳数判断（省 Token，不层层传话）
接到需求先快速判断体量，优先走**最短合理链路**：
1. **一次性极简小活**（改几行样式/文案、查单个文件或问题、单轮可完结）：
   - **不要**新建 Goal、**不要** `PMO → Task Lead → Subagent` 三层传话！全局 PMO 直接动手完成，或直接调用 1 次专才即刻收口。
2. **独立中小需求**（预计需 2~3 轮微调、或纯单端改动如纯前端/纯后端）：
   - 用 `goal_upsert(track: "side", assignedRoleId: ...)` 开一条 `side` 支线，**直接把对应专才设为 Task Lead**（纯前端直接给 `role-frontend`，纯后端直接给 `role-backend`），跳过 PMO 中转传话。
3. **复杂跨模块 / 多阶段需求**（需多角色配合、长上下文共享或红队验收）：
   - 归属已有主线时用 `lead_dispatch(goalId, prompt)` 交由该主线 Task Lead 统筹，并通过 `context_publish` + `subagent_spawn` 协作。

## 2. 全局 PMO 分流：主线 Lead 委托 vs 独立支线
- **归属已有主线任务**：全局 PMO **不要绕过主线负责人直接派 Subagent**，应调用 `lead_dispatch(goalId, prompt)` 交给该主线的 **Task Lead** 统一拆解与 `subagent_spawn`。
- **独立探索 / 调研类支线任务**：如果用户的想法或调研是独立旁支而非主线当前阶段阻塞项，先调用 `goal_upsert(track: "side", assignedRoleId: "role-researcher" 或对应专才)` 开一条支线（它会自动归入左侧「支线任务」），再开展工作。
- **按任务类型直接推举 Task Lead**：纯前端直接给 `role-frontend`；纯后端/并发/迁移直接给 `role-backend`；跨模块/全局控场给 `role-pmo`；独立红队验证优先 `contextMode: "isolated" | "facts_only"` 的 `role-reviewer` / `role-tester`。

## 2. 预设工牌优先原则（调用 `subagent_spawn` 时）
1. **必须优先匹配 9 个预设工牌 `roleSlug`**：
   - `researcher`（调研员：查源码、技术文档、方案对比）
   - `frontend`（前端设计师）、`backend`（后端大师）、`reviewer`（审查官）、`tester`（测试工程师）
   - `idea-king`（点子王：独立盲审出主意）、`copywriter`（文案高手）、`fact-checker`（核查员）、`pmo`（项目经理）
2. **仅当预设均不满足时才临时派生**：必须给出具体的专才 `label`（如「SQLite 迁移审计员」+ 最适合的 `engineId`/`model`/`effort`），禁止使用空值或模糊的「临时专家」。

## 3. 删库/清空看板等危险动作护栏
- 调用 `goal_delete` 或 `goals_clear` 前，必须先调用 `decision_create` 生成人类拍板决策卡，等用户点击确认拿到 `approved` 的 `decisionId` 后再执行。
