# CoveStack 联机协作设计方案（Co-op Room · 远期/下一期蓝图）

> 本文档沉淀 CoveStack「单机为主 + 一键联机协作」的架构设计，目标是让安装 CoveStack 的成员通过轻量中继服务器快速进入同一个项目房间，实现**任务看板共享、自由建单/接单、非对称 CLI 控制权与代码 Patch 安全合入**。

---

## 1. 核心原则与权限模型

1. **共享项目任务，不共享隐私配置**
   - 仅同步当前发起联机的**单个项目组（`projectId`）**的任务看板、灵感表与房间任务流。
   - 房主及其他成员的其余私人项目组、本机 `~/.coveworker` 全局配置、Token/Cookie 凭证与个人额度详情**绝不离开本机**。
2. **非对称控制权（房主主控 + 成员自主接入开关）**
   - **房主（Host）**：项目组的拥有者，掌握 `DecisionModal` 高危操作、Patch 验收与合入主分支的最终拍板权；可调度自己本机 CLI 以及**已主动授权接入的远程成员 CLI**。
   - **协作者（Peer）**：
     - **默认不能控制房主的 Agents / CLI**，防止误调度房主本地资源或消耗房主额度；
     - 可在共享看板中查看上下文、发起对话、新建主线/支线任务、认领任务并用**自己本机 CLI** 执行；
     - 拥有显式的 **「将本机 CLI 接入当前房间」开关**（默认关闭，且支持按引擎粒度勾选，如仅开放 `codex`），开启后才允许房主向其派单。

---

## 2. 项目任务看板怎样共享？（单一权威源架构）

为了彻底避免多人各改一份 SQLite 导致的数据冲突，联机看板采用 **Host 单一权威源（Single Source of Truth）+ 实时增量广播**：

```text
  [Peer A · CoveStack] ──┐
                         ├──(WSS 房间路由)──▶ [Relay 中继] ──▶ [Host · CoveStack]
  [Peer B · CoveStack] ──┘                                       │ (唯一权威 SQLite)
                                                                 ▼
                                               [实时广播 board:updated / task:delta]
```

1. **进房全量快照同步**
   - 成员输入房间码（如 `COVE-4920`）+ 令牌进房时，Host 打包当前项目组的 `ProjectBoardSnapshot`（Goals、Ideas、任务卡片状态、房间内共享 Sessions 与在线算力节点列表）下发给 Peer 前端渲染（**不写入 Peer 本地私有数据库**）。
2. **所有变更由 Host 统一串行落库**
   - Peer 点击「新建任务」「认领任务」「提交评论」时，通过 Relay 发送操作指令到 Host Daemon；
   - Host 校验权限与房间状态后写入本地 SQLite，再广播 `board:updated` / `message:created` 给房间内全部在线成员，保证所有人看到的任务状态、认领人、进度心跳完全一致。
3. **任务卡片扩展字段**
   - `assigneePeerId` / `assigneeName`：当前认领或执行该任务的成员标识；
   - `executionNode`：标明该任务运行在房主本机还是某位成员的节点；
   - **冲突防护**：同一任务同一时间只允许 1 个节点持有执行锁（认领后卡片显示「进行中 · 由 Alice 执行」），防止两人重复改同一份代码。

---

## 3. 代码同步与 Patch 审阅闭环

1. **轻量基线快照下发**：当任务在远程节点执行（无论是 Peer 主动认领，还是 Host 调度已接入的 Peer CLI）时，Host Daemon 按 `.gitignore` 自动过滤 `node_modules` / `target` / `dist` 等目录，将当前最新工作区（含未提交改动）打包为轻量快照发往目标节点临时沙箱（`~/.covestack/sandboxes/<runId>`）。
2. **相对路径约束**：所有跨机传输的 Prompt、Context Capsule 锚点（`file:line`）统一使用**相对仓库根目录的路径**，避免双方本机绝对路径不一致。
3. **只回传 `git diff` Patch**：远程 CLI 完成后，Runner 对沙箱生成纯文本 `changes.patch` 与 Layer A 事实摘要回传 Host；Host 将 Patch 自动应用到独立 **Git Worktree**，并在右侧审阅预览栏展示 Diff，由房主（或 `@审查官`）确认后合入主分支。

---

## 4. 工程落地拆分

1. **`packages/relay`（轻量无状态中继服务）**
   - 基于 Node + `ws` 的纯内存房间路由器，支持一键部署至自有服务器（Docker / `node dist/index.js`）；
   - 不落盘任何源码与聊天记录，负责房间创建、6 位房间码校验、成员上下线心跳与消息透传。
2. **`packages/daemon`（房间协议与远程 `WorkerNode`）**
   - 基于 `packages/daemon/src/workers/types.ts` 预留的 `WorkerNode` 接口实现 `RemoteWorkerNode`；
   - 新增 Host 房间管理接口（开房/关房/踢人/权限校验）、快照打包器与 `git apply` Worktree 接收器。
3. **`packages/web`（联机 UI）**
   - 侧边栏新增「联机房间」状态胶囊（创建房间 / 输入房间码加入 / 在线成员列表 / 「共享本机 CLI」细粒度开关）；
   - 看板卡片支持展示认领人、一键认领接单与远程运行实时波形。
