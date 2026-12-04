# CoveStack 联机协作（Co-op Room）分阶段开发计划

> 本开发计划基于 [coop-design.md](./coop-design.md) 编写，面向执行开发任务的 Agent（如 DeepSeek），明确了**每阶段目标、改动文件清单、接口契约、安全护栏与验收命令**，可直接按 Milestone 顺序推进。

---

## 仓库现状锚点（开发前必读）

- **Workspace 结构**：`package.json` 使用 npm workspaces（`packages/shared`、`packages/daemon`、`packages/web`）。
- **已预留 Worker 抽象**：`packages/daemon/src/workers/types.ts` 已定义 `WorkerNode`、`WorkerTaskSpec`、`WorkerTaskHooks`、`WorkerTaskResult`、`RemoteWorkerHandshake`；`packages/daemon/src/workers/registry.ts` 管理节点注册与调度。
- **Git Worktree 能力**：`packages/daemon/src/workers/worktree.ts` 已封装隔离 worktree 创建、Diff 提取与本地合入。
- **验证基线**：任何阶段完成后必须执行 `npm run typecheck && npm test && npm run build` 全部通过。

---

## Milestone 1：轻量中继服务 `packages/relay`

### 目标
实现一个**无状态 WebSocket 房间中继服务**（1C1G 云主机可直接运行），不存储业务源码与 SQLite，仅负责房间生命周期、鉴权路由与房主断线期间的 Patch 短期暂存。

### 改动清单
1. **新建 Workspace 包 `packages/relay/`**：
   - `packages/relay/package.json`（依赖 `ws`，`build` 使用 `tsup` 输出 `dist/index.js`）
   - `packages/relay/tsconfig.json`
   - `packages/relay/src/index.ts`：
     - 启动 HTTP + WebSocket 服务（支持 `PORT` 环境变量，默认 `4322`；提供 `GET /health`）。
     - **房间管理**：
       - `host:create` → 生成 6 位房间码（如 `COVE-4821`）与房主凭证 `hostSecret`，支持自定义或随机生成。
       - `peer:join` → 校验房间码与可选口令，分配 `peerId` 并通知 Host。
     - **消息路由**：将 Peer 的请求/心跳/产物定向透传给 Host，将 Host 的 `board:updated` / `session:updated` / 派单指令广播或单播给房间内 Peer。
     - **房主断线 Patch 暂存**：内存 Map（带 24h TTL 与单条 10MB 上限）暂存 Host 离线期间 Peer 上报的 `changes.patch` 与摘要；Host 重连完成 `hostSecret` 校验后自动补发。
     - **心跳清理**：30s ping/pong 检测，超时自动标记离线并通知房间。
2. **部署配置**：
   - `packages/relay/Dockerfile`（基于 `node:22-alpine` 极简镜像）。
3. **根 `package.json`**：将 `packages/relay` 加入 `workspaces`，补充 `test` / `typecheck` / `build` 脚本。

### 验收标准
- `packages/relay/tests/relay.test.ts`（Vitest）：覆盖开房、Peer 加入、错误房间码拒绝、Host 离线暂存 Patch 并在 Host 重连后自动补收。

---

## Milestone 2：Daemon 联机核心与快照/Patch 沙箱

### 目标
在 `packages/daemon` 实现 Host/Peer 双角色房间客户端、工作区快照同步（`.gitignore` 过滤）、远程 `RemoteWorkerNode` 执行与 `git diff` Patch 自动落入 Host Worktree。

### 改动清单
1. **共享协议类型（`packages/shared`）**：
   - `packages/shared/src/types.ts`：新增 `CoopRoomStatus`、`CoopPeerInfo`、`CoopGeniePermission`（`'off' | 'ask' | 'auto'`）、`CoopTaskClaim`。
   - `packages/shared/src/events.ts`：在 `ServerWsEvent` 中新增 `coop:state`、`coop:approval_request`。
   - `packages/shared/src/schemas.ts`：新增创建房间、加入房间、设置 Genie 权限、认领任务、审批远端唤起的 Zod Schema。
2. **快照与 Patch 引擎（`packages/daemon/src/coop/snapshot.ts`）**：
   - `packWorkspaceSnapshot(repoPath)`：基于 `git ls-files --cached --others --exclude-standard` 打包当前工作区（包含未提交改动，自动跳过 `node_modules` / `dist` / `target` / `.cove-worktrees`），限制单包体积并输出相对路径清单。
   - `unpackToSandbox(runId, archive)`：在 `~/.coveworker/sandboxes/<runId>` 解包并初始化基线 `git init && git add -A && git commit -m baseline`。
   - `extractSandboxPatch(sandboxDir)`：执行 `git diff HEAD` 生成纯文本 `changes.patch`（空改动返回空字符串）并清理沙箱。
   - `applyPatchToHostWorktree(repoPath, goalId, patchText)`：在 Host 本地调用现有 `createWorktree` 并执行 `git apply`，落入待审阅区。
3. **远程执行节点（`packages/daemon/src/workers/remote-worker.ts`）**：
   - 实现 `WorkerNode` 接口（`packages/daemon/src/workers/types.ts`），通过 Relay 通道向指定 Peer 下发 `WorkerTaskSpec`（路径统一为相对路径），并将远端回传的 `onTextDelta` / `onTraceStep` / `onHeartbeat` 接入本地任务流。
4. **房间控制器（`packages/daemon/src/coop/room-manager.ts`）**：
   - 管理当前机器的联机状态（`offline | host | peer`）、Relay WebSocket 重连、断线标为「节点离线 / 待接管」以及 Host Handoff（主动移交房主）。
   - Peer 端维护本机开放给房间的 Genie 权限映射（`off | ask | auto`）；收到房主唤起请求时：
     - `off` → 直接拒绝；
     - `ask` → 广播 `coop:approval_request` 到本机前端，等待用户点「同意/拒绝」；
     - `auto` → 直接在隔离沙箱启动本地 CLI。
5. **Daemon REST 接口（`packages/daemon/src/api/server.ts`）**：
   - `GET /api/coop/status`
   - `POST /api/coop/host`（开启房间）
   - `POST /api/coop/join`（加入房间）
   - `POST /api/coop/leave`（离开或关闭房间）
   - `PATCH /api/coop/permissions`（设置本机各 Genie 授权档位）
   - `POST /api/coop/approvals/:requestId`（Peer 同意或拒绝房主唤起请求）
   - `POST /api/coop/goals/:id/claim`（成员认领任务并使用自己本机 CLI 执行）
   - `POST /api/coop/handoff`（房主移交主控权）

### 验收标准
- `packages/daemon/tests/coop.test.ts`：
  - 验证 `packWorkspaceSnapshot` → `unpackToSandbox` → 修改文件 → `extractSandboxPatch` → `applyPatchToHostWorktree` 端到端闭环（不污染 Host 主分支）。
  - 验证 `off` 拒绝、`ask` 挂起等待审批后再执行、`auto` 直接执行。
  - 验证 Host 与 Peer（本地 mock Relay 端口）完成开房、进房、新建/认领任务与断线状态切换。

---

## Milestone 3：共享看板镜像 & 前端极简联机 UI

### 目标
保持单机零干扰体验，仅在需要时一键开房/进房；无缝把队友授权的 Genie 融入现有 `@` 列表与看板。

### 改动清单
1. **状态管理（`packages/web/src/store/useCoveStore.ts` & `packages/web/src/lib/api.ts`）**：
   - 接入 `/api/coop/*` 接口与 `coop:state`、`coop:approval_request` WebSocket 事件。
   - 当处于 `peer` 模式时，以 Host 下发的当前联机项目组快照镜像渲染看板与共享会话，不覆盖本地其他项目组。
2. **极简联机入口（`packages/web/src/components/Sidebar.tsx` + 新建 `CoopModal.tsx`）**：
   - 侧栏增加紧凑「联机」状态胶囊（未联机显示灰色 `联机`，联机中显示绿点 + 房间码/人数）。
   - 弹窗内仅 3 个清晰区块：
     - 未联机：「创建房间（选当前项目组 + 中继地址）」 / 「加入房间（输入 6 位房间码）」；
     - 房主视角：房间码一键复制、在线成员列表、「移交房主」「关闭房间」；
     - 队友视角：本机 Genie 授权表（每个 Genie 可选 `不开放 / 需确认 / 自动`）。
3. **唤起审批卡 & `@` 列表融合（`ChatWorkspace.tsx` + `App.tsx`）**：
   - 房主在 `ChatWorkspace.tsx` 输入 `@` 时，自动列出队友已授权接入的 Genie（标注来源成员，如 `后端大师 · Alice`）。
   - Peer 端收到 `coop:approval_request` 时弹出轻量确认条/卡片，点「同意」立即开始执行。
4. **看板认领与掉线接管（`packages/web/src/components/ProjectBoard.tsx`）**：
   - 卡片右上角显示认领人徽标与运行节点状态；
   - Peer 端卡片支持「认领并用本机 CLI 执行」；当节点离线时，房主可见「改派到本机 / 其他节点」按钮。

### 验收标准
- `packages/web/src/` 内禁止出现原生 `<select>`（沿用 `GlassSelect`）。
- 全仓通过 `npm run typecheck && npm test && npm run build`。
- 可选：`npm run tauri:build` 确认桌面端同步编译通过。

---

## 安全与边界红线（实现时严格遵守）

1. **禁止回传或读取未授权路径**：沙箱解包与读文件操作严格限制在 `~/.coveworker/sandboxes/<runId>` 内，校验防止路径穿越（`..`）。
2. **禁止 Peer 控制 Host 本地 CLI**：Peer 端仅能操作共享看板（建单/认领/发消息），Host 端拒绝任何来自 Peer 的直接执行 Host 本地引擎请求。
3. **严禁自动合并主分支**：所有远程回传的 Patch 必须先落入 Host 独立 Worktree，经用户或 `@审查官` 确认后才可合并。
