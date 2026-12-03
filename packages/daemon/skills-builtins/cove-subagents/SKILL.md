---
name: cove-subagents
description: Subagent 派遣、物理工作区并发、上下文胶囊（Facts vs Handoff）隔离与多轮协同最佳实践。
---

# CoveWorker Subagent 协同与上下文调度规范

在多 Agent 并行协作时，最大成本来自**反复扫库冷启动**与**草稿互相污染**。推荐按以下协议使用 MCP 工具：

## 1. 上下文隔离模式选择（`contextMode`）
- **`isolated`（盲审 / 独立验证）**：Subagent 仅收到项目第一性原理与当前明确指令，不读上游草稿与推理过程。适用于方案盲评（点子王）、红队查错（审查官）、独立端到端验收（测试工程师）。
- **`facts_only`（默认 · 省冷启动）**：自动附带当前 Goal 的 **Task Context Capsule 事实层**（关键文件映射 `fileMap`、已验证命令 `verifiedCommands`、接口契约 `factsLayer`），不传主观猜测草稿 `handoffLayer`。既省下重复探索，又守住客观底线。
- **`handoff`（顺延交接）**：同方向接力（如前端接力微调）时携带 `handoffLayer` 完整上下文。

## 2. 及时沉淀「任务上下文胶囊」
- 摸清模块结构、接口路径或跑通关键测试后，顺手调用 `context_publish` 将关键文件路径写入 `fileMap`、通过/失败命令写入 `verifiedCommands`、客观结论写入 `factsLayer`。
- 长输出请查阅折叠锚点 `#art-xxx` 并按需调 `artifact_read(artifactId)`，不要在对话里全文复制大段日志。

## 3. 工作区隔离与真实并发（`workspaceMode`）
- **`inherit`**：纯调查、读代码、追问确认优先用 `inherit`（零建分支开销）。
- **`shared_worktree`**：同任务内单线读写共享 Goal Worktree。
- **`isolated_worktree`**：同时派出多名可写开发者独立实现不同模块/对照实验方案时启用，CoveWorker 会为每个子会话分配独立物理 Worktree 锁与分支，**真正并发互不阻塞**。

## 4. 多轮续聊与递归深度
- 对未完成或需要追问细节的 Subagent，直接用 `subagent_send(childSessionId, content)` 继续对话，避免重复 `spawn` 丢失历史。
- Subagent 嵌套深度上限默认为 `3`，越接近底层越应快速收敛并回传结构化事实结论。
