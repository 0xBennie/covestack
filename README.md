# CoveStack

轻量级本地 24/7 多 CLI Agent 协同调度平台（Daemon + SQLite + MCP + Cast 风格 Web UI + Tauri v2 原生桌面应用）。

## 核心特性

- **多「项目组」隔离 + 全局共享资源池**：每个项目组拥有独立的 PMO 上下文、第一性原理、项目看板、灵感表、Git Worktree 沙箱与交付配置；9 位 Genie 工牌与 CLI 额度池全局共享。
- **纯无头 CLI 统一编排 + 自动模型发现**：原生适配 `Claude Code`、`Codex CLI`（自动读取 `~/.codex/models_cache.json`）、`Gemini / Antigravity` 与通用 CLI 模板（支持 `CatPaw CLI`、`DSH` 插件模型自动发现），并支持首次启动 CLI 检测/一键安装向导与**智能打造 Genies** 模型组合推荐。
- **统一 MCP 控制面与 Subagent 网格**：Daemon 原生提供 Streamable HTTP `/mcp` 与 stdio 桥接，支持 `subagent_spawn` / `subagent_send` 多轮深搜、Context Capsule 事实层/草稿层隔离、高危操作 `DecisionModal` 审批守卫及按目录细粒度锁。
- **顺滑交互与自动化**：支持 `/grill-me` 会话内轻量点选澄清卡、Daemon 托管 `/loop` 定时巡检、`/` 技能与指令自动补全、图片/文件上传与大图灯箱、`Cmd+K` 快速切换，以及可拖拽调宽的右侧审阅预览栏。
- **Tauri v2 原生 macOS 桌面壳**：透明融合无边框顶栏、深浅色主题联动、菜单栏托盘常驻、自动拉起/复用本地 Daemon。

## 快速启动

```bash
npm install
npm run build
npm start
```

启动后访问 `http://localhost:4321`（开发模式可运行 `npm run dev` 热更新）。

### 原生桌面应用（Tauri v2）

需先安装 Rust 工具链（`rustup`），随后可执行：

```bash
npm run tauri:dev    # 桌面端开发调试
npm run tauri:build  # 构建 CoveStack.app 安装包
```

## 测试与校验

```bash
npm run typecheck
npm test
```
