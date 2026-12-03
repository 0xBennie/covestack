---
name: cove-tabbit
description: 网页打开、页面交互、登录态浏览与前端实时调试优先使用 Tabbit 浏览器 CLI，避免对前端页面做盲目 curl。
---

# Tabbit 浏览器优先指南

当用户要求**打开网站、查看网页内容、点击/填表交互、检查渲染结果或排查前端页面**时，优先使用本机 `tabbit` CLI（若本机已安装），不要用 `curl` 代替真实浏览器访问。

## 常用用法
1. **检查与列举标签页**：`tabbit tabs`
2. **打开新页面**：`tabbit open <url>`
3. **获取页面快照 / 文本**：`tabbit snapshot <tabId>` 或 `tabbit text <tabId>`
4. **交互操作**：`tabbit click <tabId> <selector>`、`tabbit fill <tabId> <selector> <value>`、`tabbit eval <tabId> <js>`

## 行为准则
- 如 `tabbit` 返回页面无法访问、需要登录、或遇到人机验证，如实向用户反馈具体报错与当前状态，**禁止编造网页内容或绕过验证**。
- 仅当用户明确要求测试 HTTP 接口（如 `curl /api/health`）时，才使用 `curl`。
