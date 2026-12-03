import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Laptop,
  Plus,
  RefreshCw,
  Server,
  Wrench,
  X,
} from 'lucide-react';
import type { EngineConfig } from '@coveworker/shared';
import { api } from '../lib/api';
import { useCoveStore } from '../store/useCoveStore';

const ENGINE_CAPABILITIES: Record<string, string[]> = {
  gemini: ['MCP', '无头浏览器', '多模态'],
  codex: ['MCP', '沙箱执行', '高严谨代码'],
  catpaw: ['MCP', '多模型路由'],
  dsh: ['Shell 终端', '控制面 HTTP API'],
  mock: ['零 Token 模拟'],
};

const HEALTH_BADGE: Record<EngineConfig['healthStatus'], { label: string; cls: string }> = {
  ok: { label: '可用', cls: 'bg-emerald-500/15 text-emerald-400' },
  missing: { label: '未安装', cls: 'bg-slate-500/20 text-slate-400' },
  broken: { label: '环境异常', cls: 'bg-rose-500/20 text-rose-400' },
  signedout: { label: '未登录', cls: 'bg-amber-500/20 text-amber-400' },
  rate_limited: { label: '限流冷却中', cls: 'bg-amber-500/20 text-amber-300' },
};

export const EngineQuotaView: React.FC = () => {
  const { engines, quotas, workers, refreshEnginesAndQuota, setSetupWizardStep, showToast } =
    useCoveStore();
  const [checking, setChecking] = useState(false);
  const [addingCli, setAddingCli] = useState(false);

  const [newId, setNewId] = useState('');
  const [newName, setNewName] = useState('');
  const [newBin, setNewBin] = useState('');
  const [newModel, setNewModel] = useState('default');
  const [newTemplate, setNewTemplate] = useState('--cwd {{cwd}} --model {{model}} --prompt {{prompt}}');

  const quotaMap = new Map(quotas.map((q) => [q.engineId, q]));

  const handleRecheck = async () => {
    setChecking(true);
    try {
      await api.checkEngines();
      await refreshEnginesAndQuota();
      showToast('已完成本机 CLI 引擎自检');
    } finally {
      setChecking(false);
    }
  };

  const handleCreateCli = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.createEngine({
        id: newId.trim().toLowerCase(),
        name: newName.trim(),
        type: 'generic',
        binaryPath: newBin.trim(),
        defaultModel: newModel.trim() || 'default',
        availableModels: [newModel.trim() || 'default'],
        argsTemplate: newTemplate.trim(),
      });
      setAddingCli(false);
      setNewId('');
      setNewName('');
      setNewBin('');
      await refreshEnginesAndQuota();
      showToast('已挂载自定义 CLI 引擎');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '添加失败');
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <header className="flex shrink-0 items-center justify-between border-b border-[var(--cw-border)] px-7 py-4">
        <div>
          <h1 className="text-base font-semibold tracking-tight">CLI 引擎与算力节点</h1>
          <p className="text-xs text-[var(--cw-text-muted)]">
            管理本机与远程编码助手健康状态，遇到真实限流或不可用时自动按角色降级链无缝接力
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setSetupWizardStep(1)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-sky-400/35 bg-sky-500/10 px-3.5 py-1.5 text-xs font-medium text-sky-300 transition hover:bg-sky-500/20"
          >
            <Wrench className="h-3.5 w-3.5" />
            CLI 安装与引导向导
          </button>
          <button
            onClick={() => void handleRecheck()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--cw-border-strong)] bg-[var(--cw-surface)] px-3.5 py-1.5 text-xs hover:bg-[var(--cw-surface-hover)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
            重新检测本机 CLI
          </button>
          <button
            onClick={() => setAddingCli(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-500"
          >
            <Plus className="h-3.5 w-3.5" />
            挂载自定义 CLI
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-7 py-5">
        <div className="mx-auto max-w-5xl space-y-6">
          {/* Engine Cards */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {engines.map((eng) => {
              const badge = HEALTH_BADGE[eng.healthStatus];
              const q = quotaMap.get(eng.id);
              return (
                <div key={eng.id} className="cw-glass rounded-2xl p-4 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--cw-surface-strong)] ring-1 ring-[var(--cw-border)]">
                        <Cpu className="h-4 w-4 text-blue-400" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold">{eng.name}</span>
                          <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${badge.cls}`}>
                            {badge.label}
                          </span>
                        </div>
                        <div className="mt-0.5 font-mono text-[11px] text-[var(--cw-text-faint)]">
                          {eng.binaryPath} {eng.version ? `· ${eng.version}` : ''}
                        </div>
                        {(ENGINE_CAPABILITIES[eng.id] || ENGINE_CAPABILITIES[eng.type]) && (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {(ENGINE_CAPABILITIES[eng.id] || ENGINE_CAPABILITIES[eng.type]).map((cap) => (
                              <span
                                key={cap}
                                className="rounded-full border border-[var(--cw-border)] bg-[var(--cw-surface)] px-2 py-0.5 text-[10px] text-[var(--cw-text-muted)]"
                              >
                                {cap}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  <p className="mt-3 text-[11.5px] text-[var(--cw-text-muted)]">{eng.healthMessage}</p>

                  {eng.fixHint && eng.healthStatus !== 'ok' && (
                    <div className="mt-2.5 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-[11px] text-amber-300">
                      <Wrench className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{eng.fixHint}</span>
                    </div>
                  )}

                  {/* Compact Real Token Consumption Summary */}
                  {q && (
                    <div className="mt-3.5 flex items-center justify-between border-t border-[var(--cw-border)] pt-3 text-[11px] text-[var(--cw-text-muted)]">
                      <span>累计消耗（不含缓存）</span>
                      <span className="font-mono tabular-nums text-[var(--cw-text)]">
                        近 3h {(q.window3hUsedTokens / 1000).toFixed(1)}k · 近 7 天{' '}
                        {(q.window7dUsedTokens / 1000).toFixed(1)}k
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Hub / WorkerNode Topology (Local + Remote Readiness) */}
          <div className="cw-glass rounded-2xl p-5 text-xs">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Server className="h-4 w-4 text-emerald-400" />
                <span className="text-sm font-semibold">调度算力节点 (Hub / WorkerNode)</span>
              </div>
              <span className="rounded-full bg-blue-500/15 px-2.5 py-0.5 text-[11px] text-blue-400">
                已解耦架构 · 支持远期接入远程设备
              </span>
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {workers.map((w) => (
                <div
                  key={w.id}
                  className="flex items-center justify-between rounded-xl border border-[var(--cw-border)] bg-[var(--cw-bg)]/45 p-3"
                >
                  <div className="flex items-center gap-2.5">
                    <Laptop className="h-4 w-4 text-emerald-400" />
                    <div>
                      <div className="flex items-center gap-1.5 font-medium">
                        {w.name}
                        <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                      </div>
                      <div className="text-[11px] text-[var(--cw-text-faint)]">
                        支持：{w.capabilities.join(' · ')}
                      </div>
                    </div>
                  </div>
                  <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10.5px] text-emerald-400">
                    {w.status === 'busy' ? `运行中 (${w.activeRunCount})` : '在线待命'}
                  </span>
                </div>
              ))}

              <div className="flex items-start gap-2.5 rounded-xl border border-dashed border-[var(--cw-border-strong)] p-3 text-[11.5px] text-[var(--cw-text-muted)]">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-blue-400" />
                <div>
                  <div className="font-medium text-[var(--cw-text)]">
                    远程电脑 / 同事闲散 Agent 接入（V2 协议已预留）
                  </div>
                  <p className="mt-0.5 text-[11px] text-[var(--cw-text-faint)]">
                    PMO 与底层进程通过 <code className="font-mono">WorkerNode</code>{' '}
                    接口彻底解耦。后续在另一台电脑运行轻量 Runner 并连入本机 Hub，即可认领独立 Worktree 任务并回传分支。
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Add Custom Generic CLI Modal */}
      {addingCli && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleCreateCli}
            className="cw-glass w-full max-w-md rounded-2xl p-5 shadow-2xl text-xs"
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-sm font-semibold">挂载第三方 / 自定义 CLI</h3>
              <button type="button" onClick={() => setAddingCli(false)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-[var(--cw-text-muted)]">引擎唯一 ID（小写英文）</label>
                <input
                  required
                  value={newId}
                  onChange={(e) => setNewId(e.target.value)}
                  placeholder="opencode-cli"
                  className="w-full rounded-lg border border-[var(--cw-border)] bg-[var(--cw-bg)]/60 px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label className="mb-1 block text-[var(--cw-text-muted)]">显示名称</label>
                <input
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="OpenCode / Qwen CLI"
                  className="w-full rounded-lg border border-[var(--cw-border)] bg-[var(--cw-bg)]/60 px-3 py-2"
                />
              </div>
              <div>
                <label className="mb-1 block text-[var(--cw-text-muted)]">可执行命令或脚本路径</label>
                <input
                  required
                  value={newBin}
                  onChange={(e) => setNewBin(e.target.value)}
                  placeholder="opencode 或 /usr/local/bin/my-agent"
                  className="w-full rounded-lg border border-[var(--cw-border)] bg-[var(--cw-bg)]/60 px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label className="mb-1 block text-[var(--cw-text-muted)]">默认模型标识</label>
                <input
                  value={newModel}
                  onChange={(e) => setNewModel(e.target.value)}
                  className="w-full rounded-lg border border-[var(--cw-border)] bg-[var(--cw-bg)]/60 px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label className="mb-1 block text-[var(--cw-text-muted)]">
                  命令行参数模板（支持 {'{{cwd}} {{model}} {{effort}} {{prompt}}'}）
                </label>
                <input
                  value={newTemplate}
                  onChange={(e) => setNewTemplate(e.target.value)}
                  className="w-full rounded-lg border border-[var(--cw-border)] bg-[var(--cw-bg)]/60 px-3 py-2 font-mono"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAddingCli(false)}
                className="rounded-lg px-3 py-1.5 text-[var(--cw-text-muted)]"
              >
                取消
              </button>
              <button
                type="submit"
                className="rounded-lg bg-blue-600 px-4 py-1.5 font-medium text-white hover:bg-blue-500"
              >
                挂载并检测
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
