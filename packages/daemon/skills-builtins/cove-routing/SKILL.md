---
name: cove-routing
description: 多模型按强项真路由指南：主台统筹验收、独立分支编码攻坚与盲审分工（零假配额篡改）。
---

# CoveWorker 多模型强项路由指南

CoveWorker 的核心价值是**让不同订阅/API 的最强模型各司其职**（例如：Gemini / Claude 做架构与验收 → Codex 在独立分支写代码与跑单测 → 独立模型做红队盲审）。

## 1. 铁律：主台不写码，改码必派独立分支
- **主工作台（`role-pmo`）**：只负责对齐需求、定架构规则、派发独立 Worktree 分支与最终验收合流。**无论改动大小，严禁在主工作台直接改主目录业务文件**（避免锁死主会话或污染主目录阻塞合流）。
- **一步直派专才（不层层传话）**：建单时直接把最匹配的专才设为 `assignedRoleId`，随即调 `lead_dispatch(goalId, prompt, wait: false)` 异步拉起独立分支。

## 2. 按任务形态匹配预设工牌（`roleId` / `roleSlug`）
- **后端架构 / 核心逻辑 / 并发 / 算法攻坚** → `role-backend`（`backend`，后端大师，默认绑定 `Codex`）
- **自动化测试 / 回归守卫 / 类型与构建验证** → `role-tester`（`tester`，测试工程师，默认绑定 `Codex`）
- **前端界面 / 苹果极简视觉与丝滑交互** → `role-frontend`（`frontend`，前端设计师）
- **合入前红队把关（独立盲审 `contextMode: "isolated"`）** → `role-reviewer`（`reviewer`，审查官）
- **源码与外部文档深搜调研** → `role-researcher`（`researcher`，调研员）
- **路径/数字/承诺真实性核查** → `role-checker`（`fact-checker`，核查员）
- **方案盲评发散 / 界面人话文案润色** → `role-idea-king`（`idea-king`） / `role-copywriter`（`copywriter`）

> `goal_upsert` 的 `assignedRoleId` 填 `role-...`；`subagent_spawn` 的 `roleSlug` 填短名（如 `backend` / `frontend` / `reviewer`）。确需临时派生新专才时，必须提供具体职责名称（禁填“临时专家”）。
