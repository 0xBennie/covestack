---
name: cove-tabbit
description: 网页打开、页面交互、登录态浏览与前端实时调试优先使用 Tabbit 浏览器（通过 CoveStack 内置 tabbit_* MCP 工具或 ~/.local/bin/tabbit-cli），避免对前端页面做盲目 curl。
---

# Tabbit 浏览器优先指南

当用户要求**打开网站、查看网页内容、点击/填表交互、检查渲染结果或排查前端页面**时，**优先使用 CoveStack 提供的 Tabbit MCP 工具**，不要用 `curl` 代替真实浏览器访问。

## 方式一：优先调用 CoveStack MCP 工具（全 CLI 通用）
1. **诊断与列出当前标签页**：`tabbit_diagnose()`
   - 查看连接状态、所有可用 `tabId` / 分组及 `instanceId`。
2. **打开网页并抓取页面结构快照**：`tabbit_open({ url: "https://...", taskName: "调研任务" })`
   - 也支持传入 `claimTabId` 接管用户已经打开的某个标签页（保留登录态）。
3. **在标签页内执行连续 Playwright 交互**：`tabbit_run({ taskName: "调研任务", script: "await page.click(...); return await tabbit.observe({ frames: 'none', maxChars: 4000 });" })`
4. **收尾释放标签页**：`tabbit_finish({ taskName: "调研任务" })`（默认保留用户标签页，仅释放句柄）。

## 方式二：直接命令行调用（备选）
本机真实可执行文件为 `"$HOME/.local/bin/tabbit-cli"`（注意不是 `tabbit`）：
- `"$HOME/.local/bin/tabbit-cli" diagnose`
- `"$HOME/.local/bin/tabbit-cli" nodejs --task "任务名" <<'JS' ... JS`
- `"$HOME/.local/bin/tabbit-cli" finish --task "任务名"`

## 行为准则
- 如返回页面无法访问、需要登录、或遇到人机验证/CAPTCHA，**立即如实向用户反馈**，禁止编造网页内容或绕过验证。
- 仅当用户明确要求测试 HTTP 接口（如 `curl /api/health`）时，才使用 `curl`。
