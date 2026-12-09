import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  GitBranch,
  KeyRound,
  Laptop,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { EngineConfig, ExecNode, NodeProbeResult } from '@coveworker/shared';
import { api } from '../lib/api';
import { useCoveStore } from '../store/useCoveStore';
import { EngineBrandIcon, resolveEngineVendor, type EngineVendorKey } from './ui/EngineBrandIcon';

const ENGINE_CAPABILITIES: Record<string, string[]> = {
  claude: ['订阅 CLI', 'MCP', '多轮会话续接'],
  gemini: ['MCP', '浏览器调试', '多模态'],
  codex: ['MCP', '沙箱执行', '代码审查'],
  api: ['HTTP 直连', '内置读写与终端工具', '多轮记忆'],
  catpaw: ['MCP', '多模型路由'],
  dsh: ['Shell 终端', '控制面 HTTP'],
};

const BUILTIN_IDS = new Set(['claude', 'codex', 'gemini', 'catpaw', 'dsh', 'mock']);

function detectLiveKeyPreview(
  rawKey: string,
  rawUrl: string
): { vendor: EngineVendorKey; label: string } | null {
  const k = rawKey.trim().replace(/^Bearer\s+/i, '');
  const u = rawUrl.trim().toLowerCase();
  if (!k && !u) return null;
  if (/^sk-ant-/i.test(k) || u.includes('anthropic')) {
    return { vendor: 'claude', label: 'Claude' };
  }
  if (/^AIza[0-9A-Za-z_-]{6,}/.test(k) || u.includes('googleapis')) {
    return { vendor: 'gemini', label: 'Gemini' };
  }
  if (/^sk-or-/i.test(k) || u.includes('openrouter')) {
    return { vendor: 'openrouter', label: 'OpenRouter' };
  }
  if (u.includes('deepseek')) {
    return { vendor: 'deepseek', label: 'DeepSeek' };
  }
  if (/^sk-(?:proj|svcacct)-/i.test(k) || u.includes('openai.com')) {
    return { vendor: 'openai', label: 'OpenAI' };
  }
  if (u) {
    return { vendor: 'api', label: '自定义接口' };
  }
  return { vendor: 'api', label: '自动识别' };
}

const HEALTH_LABEL: Record<
  EngineConfig['healthStatus'],
  { label: string; tone: 'ready' | 'warn' | 'muted' | 'error' }
> = {
  ok: { label: '就绪', tone: 'ready' },
  missing: { label: '未安装', tone: 'muted' },
  broken: { label: '异常', tone: 'error' },
  signedout: { label: '待配密钥', tone: 'warn' },
  rate_limited: { label: '限流冷却', tone: 'warn' },
};

const NODE_STATUS_LABEL: Record<
  ExecNode['status'],
  { label: string; tone: 'ready' | 'warn' | 'error' }
> = {
  online: { label: '就绪', tone: 'ready' },
  degraded: { label: '待处理', tone: 'warn' },
  offline: { label: '离线', tone: 'error' },
};

function toneBadgeClass(tone: 'ready' | 'warn' | 'muted' | 'error'): string {
  switch (tone) {
    case 'ready':
      return 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400';
    case 'warn':
      return 'bg-amber-500/12 text-amber-600 dark:text-amber-400';
    case 'error':
      return 'bg-rose-500/12 text-rose-600 dark:text-rose-400';
    default:
      return 'bg-[var(--cw-card-soft)] text-[var(--cw-text-faint)]';
  }
}

function formatCompactPath(raw: string | null | undefined): string {
  if (!raw) return '默认工作区';
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  const appMatch = trimmed.match(/\/Applications\/([^/]+\.app)\/.*\/([^/]+)$/);
  if (appMatch) {
    return `${appMatch[1]}/…/${appMatch[2]}`;
  }
  const parts = trimmed.split('/').filter(Boolean);
  if (parts.length <= 4) return trimmed;
  return `…/${parts.slice(-3).join('/')}`;
}

function formatCapabilityName(cap: string): string {
  if (cap === 'claude') return 'Claude Code';
  if (cap === 'codex') return 'Codex';
  if (cap === 'gemini') return 'Antigravity';
  if (cap === 'api') return 'API 直连';
  return cap;
}

function formatCleanVersion(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const match = raw.match(/\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?/);
  if (match) return `v${match[0]}`;
  const cleaned = raw.replace(/\([^)]*\)/g, '').trim();
  return cleaned || null;
}

const CLI_LOGIN_COMMANDS: Record<string, string> = {
  claude: 'claude auth login',
  codex: 'codex login',
  gemini: 'agy auth login',
};

export const EngineQuotaView: React.FC = () => {
  const {
    engines,
    quotas,
    nodes,
    activeProjectId,
    refreshEnginesAndQuota,
    refreshCollaboration,
    refreshRoles,
    openShareModal,
    setSetupWizardStep,
    showToast,
  } = useCoveStore();

  const [checking, setChecking] = useState(false);
  const [addingCli, setAddingCli] = useState(false);

  const [newId, setNewId] = useState('');
  const [newName, setNewName] = useState('');
  const [newBin, setNewBin] = useState('');
  const [newModel, setNewModel] = useState('default');
  const [newTemplate, setNewTemplate] = useState(
    '--cwd {{cwd}} --model {{model}} --prompt {{prompt}}'
  );

  // Inline 1-Paste Direct API Auto-Connect State
  const apiKeyInputRef = useRef<HTMLInputElement | null>(null);
  const relayUrlInputRef = useRef<HTMLInputElement | null>(null);
  const [inlineApiOpen, setInlineApiOpen] = useState(false);
  const [updatingApiEngine, setUpdatingApiEngine] = useState<EngineConfig | null>(null);
  const [inlineApiKey, setInlineApiKey] = useState('');
  const [showApiKeyPlain, setShowApiKeyPlain] = useState(false);
  const [showCustomRelay, setShowCustomRelay] = useState(false);
  const [inlineRelayUrl, setInlineRelayUrl] = useState('');
  const [connectingApi, setConnectingApi] = useState(false);
  const [inlineApiFeedback, setInlineApiFeedback] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  // SSH Execution Node Modal State (default concurrency = 1 for safe personal subscription hosting)
  const [addingNode, setAddingNode] = useState(false);
  const [nodeName, setNodeName] = useState('');
  const [sshHost, setSshHost] = useState('');
  const [repoPath, setRepoPath] = useState('');
  const [maxConcurrency, setMaxConcurrency] = useState(1);
  const [probingDraft, setProbingDraft] = useState(false);
  const [draftProbe, setDraftProbe] = useState<NodeProbeResult | null>(null);
  const [probedSignature, setProbedSignature] = useState('');
  const [savingNode, setSavingNode] = useState(false);
  const [probingNodeId, setProbingNodeId] = useState<string | null>(null);
  const [copiedCliCmdId, setCopiedCliCmdId] = useState<string | null>(null);

  const quotaMap = new Map(quotas.map((q) => [q.engineId, q]));
  const apiEngines = engines.filter((e) => e.type === 'api');
  const cliEngines = engines.filter((e) => e.id !== 'mock' && e.type !== 'api');
  const readyCliEngines = cliEngines.filter((e) => e.healthStatus === 'ok');
  const pendingCliEngines = cliEngines
    .filter((e) => e.healthStatus !== 'ok')
    .sort((a, b) => {
      const rank = (s: EngineConfig['healthStatus']) =>
        s === 'signedout' ? 0 : s === 'rate_limited' || s === 'broken' ? 1 : 2;
      return rank(a.healthStatus) - rank(b.healthStatus);
    });

  const currentDraftSignature = `${sshHost.trim()}::${repoPath.trim()}`;
  const canSaveNode =
    Boolean(nodeName.trim()) &&
    Boolean(sshHost.trim()) &&
    Boolean(repoPath.trim()) &&
    Boolean(draftProbe?.ok) &&
    probedSignature === currentDraftSignature;

  const focusInlineApiInput = (targetEngine: EngineConfig | null = null) => {
    setUpdatingApiEngine(targetEngine);
    setInlineApiOpen(true);
    setInlineApiFeedback(null);
    if (targetEngine) {
      const existingBase = targetEngine.envVars?.COVE_API_BASE_URL || targetEngine.binaryPath || '';
      const isStandardOfficial =
        /api\.anthropic\.com|api\.openai\.com|api\.deepseek\.com|openrouter\.ai|generativelanguage\.googleapis\.com|api\.moonshot\.cn|dashscope\.aliyuncs\.com|api\.siliconflow\.cn|open\.bigmodel\.cn|api\.x\.ai|api\.groq\.com/i.test(
          existingBase
        );
      setInlineRelayUrl(isStandardOfficial ? '' : existingBase);
      setShowCustomRelay(!isStandardOfficial && Boolean(existingBase));
    } else {
      setInlineRelayUrl('');
      setShowCustomRelay(false);
    }
    setInlineApiKey('');
    setTimeout(() => {
      apiKeyInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      apiKeyInputRef.current?.focus();
    }, 30);
  };

  const handleAutoConnectApi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (connectingApi || (!inlineApiKey.trim() && !inlineRelayUrl.trim())) return;
    setConnectingApi(true);
    setInlineApiFeedback(null);
    try {
      const res = await api.autoConnectApiEngine({
        apiKey: inlineApiKey.trim() || 'local',
        baseUrl: showCustomRelay && inlineRelayUrl.trim() ? inlineRelayUrl.trim() : undefined,
        engineId: updatingApiEngine?.id,
      });
      if (!res.ok) {
        setInlineApiFeedback({ ok: false, message: res.message });
        if (res.needBaseUrl) {
          setShowCustomRelay(true);
          setTimeout(() => relayUrlInputRef.current?.focus(), 40);
        }
        return;
      }

      setInlineApiKey('');
      setInlineRelayUrl('');
      setShowCustomRelay(false);
      setUpdatingApiEngine(null);
      setInlineApiOpen(false);
      setInlineApiFeedback(null);
      await refreshEnginesAndQuota();
      showToast(`${res.message} · 可在 Genies 工牌或对话模型栏中按需选用`);
    } catch (err) {
      setInlineApiFeedback({
        ok: false,
        message: err instanceof Error ? err.message : '自动连接失败，请检查网络或密钥',
      });
    } finally {
      setConnectingApi(false);
    }
  };

  const handleDeleteCustomEngine = async (eng: EngineConfig) => {
    try {
      await api.deleteEngine(eng.id);
      await Promise.all([refreshEnginesAndQuota(), refreshRoles()]);
      showToast(`已移除引擎「${eng.name}」`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '移除引擎失败');
    }
  };

  const handleRecheck = async () => {
    setChecking(true);
    try {
      await api.checkEngines();
      await Promise.all([refreshEnginesAndQuota(), refreshCollaboration(activeProjectId)]);
      showToast('已刷新全部引擎与节点状态');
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
      showToast('已挂载自定义 CLI');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '挂载失败');
    }
  };

  const handleProbeDraftNode = async () => {
    if (!sshHost.trim() || !repoPath.trim() || probingDraft) return;
    setProbingDraft(true);
    try {
      const probe = await api.probeDraftNode(activeProjectId, {
        name: nodeName.trim() || sshHost.trim(),
        kind: 'ssh',
        sshHost: sshHost.trim(),
        repoPath: repoPath.trim(),
        maxConcurrency: Math.max(1, maxConcurrency),
      });
      setDraftProbe(probe);
      setProbedSignature(currentDraftSignature);
      if (probe.ok) {
        showToast('远程节点连通与 CLI 登录态验证通过');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '探测远程节点失败');
    } finally {
      setProbingDraft(false);
    }
  };

  const handleSaveNode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSaveNode || savingNode) return;
    setSavingNode(true);
    try {
      await api.createNode(activeProjectId, {
        name: nodeName.trim(),
        kind: 'ssh',
        sshHost: sshHost.trim(),
        repoPath: repoPath.trim(),
        maxConcurrency: Math.max(1, maxConcurrency),
      });
      setAddingNode(false);
      setNodeName('');
      setSshHost('');
      setRepoPath('');
      setMaxConcurrency(1);
      setDraftProbe(null);
      setProbedSignature('');
      await refreshCollaboration(activeProjectId);
      showToast('已接入远程算力节点');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存节点失败');
    } finally {
      setSavingNode(false);
    }
  };

  const handleReprobeNode = async (nodeId: string) => {
    if (probingNodeId) return;
    setProbingNodeId(nodeId);
    try {
      const probe = await api.probeNode(nodeId);
      await refreshCollaboration(activeProjectId);
      showToast(probe.ok ? '节点已刷新' : `节点异常：${probe.message}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '重测节点失败');
    } finally {
      setProbingNodeId(null);
    }
  };

  const handleDeleteNode = async (node: ExecNode) => {
    try {
      await api.deleteNode(node.id);
      await refreshCollaboration(activeProjectId);
      showToast(`已移除节点「${node.name}」`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '节点使用中，暂无法移除');
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <header className="flex shrink-0 items-center justify-between gap-4 border-b border-[var(--cw-border)] px-8 py-4">
        <div className="min-w-0 flex-1">
          <h1 className="text-[15px] font-semibold tracking-tight text-[var(--cw-text)]">
            引擎与节点
          </h1>
          <p className="mt-0.5 truncate text-xs text-[var(--cw-text-muted)]">
            支持直连 API（Anthropic / OpenAI 兼容）、本机订阅 CLI 与远程 SSH 托管节点
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
          <button
            type="button"
            onClick={() => void handleRecheck()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--cw-border-strong)] bg-[var(--cw-surface)] px-3 py-1.5 text-xs font-medium text-[var(--cw-text)] transition hover:bg-[var(--cw-surface-hover)]"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-[var(--cw-text-muted)] ${checking ? 'animate-spin' : ''}`}
            />
            <span>重新检测</span>
          </button>
          <button
            type="button"
            onClick={() => openShareModal({ tab: 'publish' })}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--cw-border-strong)] bg-[var(--cw-surface)] px-3 py-1.5 text-xs font-medium text-[var(--cw-text)] transition hover:bg-[var(--cw-surface-hover)]"
          >
            <Users className="h-3.5 w-3.5 text-[var(--cw-text-muted)]" />
            <span>共享与凭证</span>
          </button>
          <button
            type="button"
            onClick={() => focusInlineApiInput(null)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--cw-border-strong)] bg-[var(--cw-surface)] px-3 py-1.5 text-xs font-medium text-[var(--cw-text)] transition hover:bg-[var(--cw-surface-hover)]"
          >
            <KeyRound className="h-3.5 w-3.5 text-[var(--cw-text-muted)]" />
            <span>添加直连 API</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setDraftProbe(null);
              setProbedSignature('');
              setMaxConcurrency(1);
              setAddingNode(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--cw-text)] px-3.5 py-1.5 text-xs font-medium text-[var(--cw-bg)] transition hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>添加远程节点</span>
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-8 py-6">
        <div className="mx-auto max-w-4xl space-y-8">
          {/* Section 1: Direct API Engines (Inline 1-Paste Auto-Connect, Zero Form Friction) */}
          <section className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <div className="flex flex-wrap items-baseline gap-2">
                <h2 className="text-[13px] font-semibold text-[var(--cw-text)]">直连 API 引擎</h2>
                <span className="text-xs text-[var(--cw-text-faint)]">
                  粘贴 API Key 自动识别服务商与可用模型，连接后不改现有配置，按需为各 Genie 选择模型
                </span>
              </div>
              {apiEngines.length > 0 && !inlineApiOpen && (
                <button
                  type="button"
                  onClick={() => focusInlineApiInput(null)}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-medium text-[var(--cw-text-muted)] transition hover:text-[var(--cw-text)]"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>添加另一个 Key</span>
                </button>
              )}
            </div>

            {apiEngines.length > 0 && (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {apiEngines.map((eng) => {
                  const health = HEALTH_LABEL[eng.healthStatus] || HEALTH_LABEL.missing;
                  const q = quotaMap.get(eng.id);
                  const used3h = q ? (q.window3hUsedTokens / 1000).toFixed(1) : '0.0';
                  const used7d = q ? (q.window7dUsedTokens / 1000).toFixed(1) : '0.0';
                  const keyHint = eng.envVars?.COVE_API_KEY_HINT;
                  const vendor = resolveEngineVendor({
                    id: eng.id,
                    type: eng.type,
                    name: eng.name,
                    baseUrl: eng.envVars?.COVE_API_BASE_URL,
                  });

                  return (
                    <div
                      key={eng.id}
                      className="cw-glass group flex min-w-0 flex-col justify-between rounded-2xl p-4 text-xs transition hover:border-[var(--cw-border-strong)]"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-start gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--cw-border)] bg-[var(--cw-card-soft)] text-[var(--cw-text)]">
                            <EngineBrandIcon vendor={vendor} size={19} />
                          </div>

                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-[13.5px] font-semibold tracking-tight text-[var(--cw-text)]">
                                {eng.name}
                              </span>
                              <span
                                className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium ${toneBadgeClass(
                                  health.tone
                                )}`}
                              >
                                {health.label}
                              </span>
                              {keyHint && (
                                <span className="font-mono text-[10.5px] text-[var(--cw-text-faint)]">
                                  {keyHint}
                                </span>
                              )}
                            </div>

                            <div className="mt-1 flex items-center gap-1.5 truncate text-[11px] text-[var(--cw-text-muted)]">
                              <span className="truncate font-mono">
                                默认 {eng.defaultModel}
                              </span>
                              <span className="text-[var(--cw-text-faint)]">·</span>
                              <span className="shrink-0 text-[var(--cw-text-faint)]">
                                {eng.availableModels.length} 个模型
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            type="button"
                            onClick={() => focusInlineApiInput(eng)}
                            title="粘贴新密钥并刷新可用模型"
                            className="rounded-lg border border-[var(--cw-border)] bg-[var(--cw-surface)] px-2 py-1 text-[10.5px] font-medium text-[var(--cw-text-muted)] transition hover:border-[var(--cw-border-strong)] hover:text-[var(--cw-text)]"
                          >
                            更换密钥
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDeleteCustomEngine(eng)}
                            title="移除该 API 连接"
                            className="rounded-lg p-1.5 text-[var(--cw-text-faint)] transition hover:bg-rose-500/12 hover:text-rose-500"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-[var(--cw-border)] pt-2.5 text-[11px]">
                        <span
                          title={eng.envVars?.COVE_API_BASE_URL || eng.binaryPath}
                          className="truncate font-mono text-[10.5px] text-[var(--cw-text-faint)]"
                        >
                          {eng.envVars?.COVE_API_BASE_URL || eng.binaryPath}
                        </span>
                        <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-[var(--cw-text-faint)]">
                          3h {used3h}k · 7d {used7d}k
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {(apiEngines.length === 0 || inlineApiOpen) &&
              (() => {
                const livePreview = detectLiveKeyPreview(inlineApiKey, inlineRelayUrl);
                return (
                  <form
                    onSubmit={handleAutoConnectApi}
                    className="cw-glass space-y-2.5 rounded-2xl p-4 text-xs"
                  >
                    {updatingApiEngine && (
                      <div className="flex items-center justify-between text-[11.5px] text-[var(--cw-text-muted)]">
                        <span>
                          正在更新 <strong className="text-[var(--cw-text)]">{updatingApiEngine.name}</strong> 的密钥并重新拉取可用模型
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setUpdatingApiEngine(null);
                            setInlineApiOpen(false);
                            setInlineApiFeedback(null);
                          }}
                          className="text-[var(--cw-text-faint)] hover:text-[var(--cw-text)]"
                        >
                          取消
                        </button>
                      </div>
                    )}

                    <div className="flex items-center gap-2">
                      <div className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl border border-[var(--cw-border-strong)] bg-[var(--cw-surface)] px-3.5 py-2 transition focus-within:border-[var(--cw-text)]">
                        {livePreview ? (
                          <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-[var(--cw-card-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--cw-text)]">
                            <EngineBrandIcon vendor={livePreview.vendor} size={13} />
                            <span>{livePreview.label}</span>
                          </span>
                        ) : (
                          <KeyRound className="h-4 w-4 shrink-0 text-[var(--cw-text-faint)]" />
                        )}

                        <input
                          ref={apiKeyInputRef}
                          type={showApiKeyPlain ? 'text' : 'password'}
                          autoComplete="off"
                          spellCheck={false}
                          disabled={connectingApi}
                          value={inlineApiKey}
                          onChange={(e) => {
                            setInlineApiKey(e.target.value);
                            if (inlineApiFeedback) setInlineApiFeedback(null);
                          }}
                          placeholder="粘贴 API Key 即可一键自动连接（支持 Claude / OpenAI / Gemini / DeepSeek / OpenRouter / Kimi / Qwen…）"
                          className="min-w-0 flex-1 bg-transparent font-mono text-[12.5px] text-[var(--cw-text)] outline-none placeholder:font-sans placeholder:text-[var(--cw-text-faint)]"
                        />

                        {inlineApiKey && (
                          <button
                            type="button"
                            tabIndex={-1}
                            onClick={() => setShowApiKeyPlain((v) => !v)}
                            title={showApiKeyPlain ? '隐藏密钥' : '查看密钥'}
                            className="shrink-0 rounded p-1 text-[var(--cw-text-faint)] transition hover:text-[var(--cw-text)]"
                          >
                            {showApiKeyPlain ? (
                              <EyeOff className="h-3.5 w-3.5" />
                            ) : (
                              <Eye className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}
                      </div>

                      <button
                        type="submit"
                        disabled={
                          connectingApi || (!inlineApiKey.trim() && !inlineRelayUrl.trim())
                        }
                        className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[var(--cw-text)] px-4 py-2.5 text-xs font-medium text-[var(--cw-bg)] transition hover:opacity-90 disabled:opacity-35"
                      >
                        {connectingApi && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        <span>
                          {connectingApi
                            ? '自动识别连接中…'
                            : updatingApiEngine
                              ? '更新并连接'
                              : '连接'}
                        </span>
                      </button>

                      {apiEngines.length > 0 && !updatingApiEngine && (
                        <button
                          type="button"
                          onClick={() => {
                            setInlineApiOpen(false);
                            setInlineApiFeedback(null);
                          }}
                          className="shrink-0 rounded-xl px-2.5 py-2 text-xs text-[var(--cw-text-muted)] hover:bg-[var(--cw-surface-hover)]"
                        >
                          收起
                        </button>
                      )}
                    </div>

                    {showCustomRelay && (
                      <div className="flex items-center gap-2 rounded-xl border border-[var(--cw-border)] bg-[var(--cw-card-soft)] px-3.5 py-2">
                        <span className="shrink-0 text-[11px] font-medium text-[var(--cw-text-muted)]">
                          中转 / 本地地址
                        </span>
                        <input
                          ref={relayUrlInputRef}
                          type="text"
                          spellCheck={false}
                          disabled={connectingApi}
                          value={inlineRelayUrl}
                          onChange={(e) => {
                            setInlineRelayUrl(e.target.value);
                            if (inlineApiFeedback) setInlineApiFeedback(null);
                          }}
                          placeholder="https://api.your-relay.com/v1 或 http://127.0.0.1:11434/v1（官方 Key 留空即可）"
                          className="min-w-0 flex-1 bg-transparent font-mono text-xs text-[var(--cw-text)] outline-none placeholder:font-sans placeholder:text-[var(--cw-text-faint)]"
                        />
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-[11px] text-[var(--cw-text-faint)]">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="inline-flex items-center gap-1">
                          <EngineBrandIcon vendor="claude" size={12} />
                          <span>Claude</span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <EngineBrandIcon vendor="openai" size={12} />
                          <span>OpenAI</span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <EngineBrandIcon vendor="gemini" size={12} />
                          <span>Gemini</span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <EngineBrandIcon vendor="deepseek" size={12} />
                          <span>DeepSeek</span>
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <EngineBrandIcon vendor="openrouter" size={12} />
                          <span>OpenRouter</span>
                        </span>
                        <span>· 自动识别协议并同步可用模型列表，密钥本地脱敏保存</span>
                      </div>

                      <button
                        type="button"
                        onClick={() => setShowCustomRelay((v) => !v)}
                        className="inline-flex items-center gap-0.5 text-[11px] font-medium text-[var(--cw-text-muted)] transition hover:text-[var(--cw-text)]"
                      >
                        <span>{showCustomRelay ? '收起中转地址' : '第三方中转地址 (可选)'}</span>
                        {showCustomRelay ? (
                          <ChevronUp className="h-3 w-3" />
                        ) : (
                          <ChevronDown className="h-3 w-3" />
                        )}
                      </button>
                    </div>

                    {inlineApiFeedback && (
                      <div
                        className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-[11.5px] ${
                          inlineApiFeedback.ok
                            ? 'border-emerald-500/30 bg-emerald-500/8 text-emerald-600 dark:text-emerald-400'
                            : 'border-rose-500/30 bg-rose-500/8 text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {inlineApiFeedback.ok ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span>{inlineApiFeedback.message}</span>
                      </div>
                    )}
                  </form>
                );
              })()}
          </section>

          {/* Section 2: Execution Nodes (macOS System Settings Inset Group) */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <div className="flex items-baseline gap-2">
                <h2 className="text-[13px] font-semibold text-[var(--cw-text)]">算力节点</h2>
                <span className="text-xs text-[var(--cw-text-faint)]">
                  {nodes.length} 台机器 · 在独立 Git Worktree 中执行与同步改动
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSetupWizardStep(1)}
                className="text-xs text-[var(--cw-text-muted)] transition hover:text-[var(--cw-text)]"
              >
                环境配置向导
              </button>
            </div>

            <div className="cw-glass divide-y divide-[var(--cw-border)] overflow-hidden rounded-2xl">
              {nodes.map((node) => {
                const statusInfo = NODE_STATUS_LABEL[node.status] || NODE_STATUS_LABEL.offline;
                const isProbing = probingNodeId === node.id;
                const isBusy = node.activeRunCount > 0;
                const fullLocation =
                  node.kind === 'ssh'
                    ? `${node.sshHost}:${node.repoPath}`
                    : node.repoPath || '本机当前仓库';

                return (
                  <div
                    key={node.id}
                    className="flex items-center justify-between gap-4 px-5 py-3.5 text-xs transition hover:bg-[var(--cw-surface-hover)]/45"
                  >
                    <div className="flex min-w-0 items-center gap-3.5">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--cw-border)] bg-[var(--cw-card-soft)] text-[var(--cw-text-muted)]">
                        {node.kind === 'local' ? (
                          <Laptop className="h-4 w-4" strokeWidth={1.75} />
                        ) : (
                          <Server className="h-4 w-4" strokeWidth={1.75} />
                        )}
                      </div>

                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[13.5px] font-medium text-[var(--cw-text)]">
                            {node.name}
                          </span>
                          <span
                            className={`rounded-md px-1.5 py-0.5 text-[10.5px] font-medium ${toneBadgeClass(
                              isBusy ? 'ready' : statusInfo.tone
                            )}`}
                          >
                            {isBusy
                              ? `运行中 ${node.activeRunCount}/${node.maxConcurrency}`
                              : statusInfo.label}
                          </span>
                          {node.kind === 'ssh' && (
                            <span className="rounded-md border border-[var(--cw-border)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--cw-text-muted)]">
                              SSH
                            </span>
                          )}
                        </div>

                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--cw-text-muted)]">
                          <span className="inline-flex items-center gap-1 font-mono">
                            <GitBranch className="h-3 w-3 text-[var(--cw-text-faint)]" />
                            <span>{node.branch || 'main'}</span>
                            {node.headSha && (
                              <span className="text-[var(--cw-text-faint)]">
                                @{node.headSha.slice(0, 7)}
                              </span>
                            )}
                          </span>
                          <span className="text-[var(--cw-text-faint)]">·</span>
                          <span
                            title={fullLocation}
                            className="max-w-[320px] truncate font-mono text-[var(--cw-text-faint)]"
                          >
                            {node.kind === 'ssh'
                              ? `${node.sshHost} · ${formatCompactPath(node.repoPath)}`
                              : formatCompactPath(node.repoPath)}
                          </span>
                          <span className="text-[var(--cw-text-faint)]">·</span>
                          <span className="text-[var(--cw-text-faint)]">
                            并发 {node.maxConcurrency}
                          </span>
                        </div>

                        {node.lastProbe && !node.lastProbe.ok && (
                          <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-rose-500">
                            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                            <span>{node.lastProbe.message}</span>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {node.capabilities.length > 0 && (
                        <div className="flex flex-wrap items-center justify-end gap-1">
                          {node.capabilities.map((cap) => (
                            <span
                              key={cap}
                              className="rounded-md border border-[var(--cw-border)] bg-[var(--cw-card-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--cw-text-muted)]"
                            >
                              {formatCapabilityName(cap)}
                            </span>
                          ))}
                        </div>
                      )}

                      <div className="flex items-center gap-0.5 pl-1">
                        <button
                          type="button"
                          disabled={isProbing}
                          onClick={() => void handleReprobeNode(node.id)}
                          title="重新探测节点连通与 CLI 登录态"
                          className="rounded-lg p-1.5 text-[var(--cw-text-muted)] transition hover:bg-[var(--cw-surface-hover)] hover:text-[var(--cw-text)]"
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${isProbing ? 'animate-spin' : ''}`} />
                        </button>
                        {node.kind === 'ssh' && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDeleteNode(node)}
                            title={isBusy ? '节点有活跃任务，暂不可移除' : '移除节点'}
                            className="rounded-lg p-1.5 text-[var(--cw-text-faint)] transition hover:bg-rose-500/12 hover:text-rose-500 disabled:opacity-35"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Section 3: Local CLI Engines (2-Column Apple Bento Cards + Status Tiering) */}
          <section className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <div className="flex flex-wrap items-baseline gap-2">
                <h2 className="text-[13px] font-semibold text-[var(--cw-text)]">本机 CLI 引擎</h2>
                <span className="text-xs text-[var(--cw-text-faint)]">
                  已就绪 {readyCliEngines.length} / {cliEngines.length} · 直接复用本机已登录订阅，零 OAuth 导出
                </span>
              </div>
              <button
                type="button"
                onClick={() => setAddingCli(true)}
                className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-medium text-[var(--cw-text-muted)] transition hover:text-[var(--cw-text)]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>挂载自定义 CLI</span>
              </button>
            </div>

            {readyCliEngines.length > 0 && (
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {readyCliEngines.map((eng) => {
                  const vendor = resolveEngineVendor({
                    id: eng.id,
                    type: eng.type,
                    name: eng.name,
                    baseUrl: eng.binaryPath,
                  });
                  const cleanVer = formatCleanVersion(eng.version);
                  const q = quotaMap.get(eng.id);
                  const used3h = q ? (q.window3hUsedTokens / 1000).toFixed(1) : '0.0';
                  const used7d = q ? (q.window7dUsedTokens / 1000).toFixed(1) : '0.0';
                  const caps = ENGINE_CAPABILITIES[eng.id] || ENGINE_CAPABILITIES[eng.type] || [];
                  const isRemovable = !BUILTIN_IDS.has(eng.id);

                  return (
                    <div
                      key={eng.id}
                      className="cw-glass group flex min-w-0 flex-col justify-between rounded-2xl p-4 text-xs transition hover:border-[var(--cw-border-strong)]"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex min-w-0 items-start gap-3">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--cw-border)] bg-[var(--cw-card-soft)] text-[var(--cw-text)]">
                            <EngineBrandIcon vendor={vendor} size={19} />
                          </div>

                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="truncate text-[13.5px] font-semibold tracking-tight text-[var(--cw-text)]">
                                {eng.name}
                              </span>
                              <span
                                className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium ${toneBadgeClass(
                                  'ready'
                                )}`}
                              >
                                就绪
                              </span>
                              {cleanVer && (
                                <span className="font-mono text-[10.5px] text-[var(--cw-text-faint)]">
                                  {cleanVer}
                                </span>
                              )}
                            </div>

                            <div className="mt-1 flex items-center gap-1.5 truncate text-[11px] text-[var(--cw-text-muted)]">
                              <span className="truncate font-mono text-[var(--cw-text-muted)]">
                                默认 {eng.defaultModel}
                              </span>
                              <span className="text-[var(--cw-text-faint)]">·</span>
                              <span
                                title={eng.binaryPath}
                                className="truncate font-mono text-[var(--cw-text-faint)]"
                              >
                                {formatCompactPath(eng.binaryPath)}
                              </span>
                            </div>
                          </div>
                        </div>

                        {isRemovable && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteCustomEngine(eng)}
                            title="移除自定义 CLI"
                            className="shrink-0 rounded-lg p-1.5 text-[var(--cw-text-faint)] opacity-0 transition group-hover:opacity-100 hover:bg-rose-500/12 hover:text-rose-500"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>

                      <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-[var(--cw-border)] pt-2.5 text-[11px]">
                        <div className="flex min-w-0 flex-wrap items-center gap-1">
                          {caps.slice(0, 3).map((cap) => (
                            <span
                              key={cap}
                              className="rounded-md bg-[var(--cw-card-soft)] px-2 py-0.5 text-[10px] font-medium text-[var(--cw-text-muted)]"
                            >
                              {cap}
                            </span>
                          ))}
                        </div>

                        <span className="shrink-0 font-mono text-[10.5px] tabular-nums text-[var(--cw-text-faint)]">
                          3h {used3h}k · 7d {used7d}k
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {pendingCliEngines.length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[11.5px] font-medium text-[var(--cw-text-faint)]">
                    待登录或未安装 ({pendingCliEngines.length})
                  </span>
                </div>

                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
                  {pendingCliEngines.map((eng) => {
                    const vendor = resolveEngineVendor({
                      id: eng.id,
                      type: eng.type,
                      name: eng.name,
                      baseUrl: eng.binaryPath,
                    });
                    const rawHealth = HEALTH_LABEL[eng.healthStatus] || HEALTH_LABEL.missing;
                    const health =
                      eng.healthStatus === 'signedout'
                        ? { label: '未登录', tone: 'warn' as const }
                        : rawHealth;
                    const cleanVer = formatCleanVersion(eng.version);
                    const loginCmd =
                      eng.healthStatus === 'signedout' ? CLI_LOGIN_COMMANDS[eng.id] : undefined;
                    const isRemovable = !BUILTIN_IDS.has(eng.id);

                    return (
                      <div
                        key={eng.id}
                        className="group flex min-w-0 flex-col justify-between gap-2.5 rounded-2xl border border-dashed border-[var(--cw-border-strong)] bg-[var(--cw-card-soft)]/50 p-3.5 text-xs transition hover:bg-[var(--cw-surface)]/80"
                      >
                        <div className="flex items-center justify-between gap-2.5">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <div className="flex h-8.5 w-8.5 shrink-0 items-center justify-center rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] text-[var(--cw-text-muted)]">
                              <EngineBrandIcon vendor={vendor} size={16} />
                            </div>

                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="truncate text-[13px] font-medium text-[var(--cw-text)]/85">
                                  {eng.name}
                                </span>
                                <span
                                  className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium ${toneBadgeClass(
                                    health.tone
                                  )}`}
                                >
                                  {health.label}
                                </span>
                                {cleanVer && (
                                  <span className="font-mono text-[10.5px] text-[var(--cw-text-faint)]">
                                    {cleanVer}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1.5">
                            {loginCmd ? (
                              <button
                                type="button"
                                onClick={() => {
                                  void navigator.clipboard?.writeText(loginCmd);
                                  setCopiedCliCmdId(eng.id);
                                  showToast(`已复制「${loginCmd}」，在终端执行后点击重新检测`);
                                  setTimeout(() => setCopiedCliCmdId(null), 1800);
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-[var(--cw-border-strong)] bg-[var(--cw-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--cw-text)] transition hover:bg-[var(--cw-surface-hover)]"
                              >
                                {copiedCliCmdId === eng.id ? (
                                  <Check className="h-3 w-3 text-emerald-500" />
                                ) : (
                                  <Copy className="h-3 w-3 text-[var(--cw-text-muted)]" />
                                )}
                                <span>{copiedCliCmdId === eng.id ? '已复制' : '复制登录命令'}</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setSetupWizardStep(1)}
                                className="inline-flex items-center gap-1 rounded-lg border border-[var(--cw-border)] bg-[var(--cw-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--cw-text-muted)] transition hover:border-[var(--cw-border-strong)] hover:text-[var(--cw-text)]"
                              >
                                <span>配置指引</span>
                                <ArrowUpRight className="h-3 w-3" />
                              </button>
                            )}

                            {isRemovable && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteCustomEngine(eng)}
                                title="移除自定义 CLI"
                                className="rounded-lg p-1.5 text-[var(--cw-text-faint)] transition hover:bg-rose-500/12 hover:text-rose-500"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div
                          title={eng.binaryPath}
                          className="truncate text-[11px] text-[var(--cw-text-faint)]"
                        >
                          {loginCmd ? (
                            <>
                              在终端运行 <code className="rounded bg-[var(--cw-surface)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--cw-text-muted)]">{loginCmd}</code> 完成授权，或改用上方直连 API / 远程节点
                            </>
                          ) : (
                            eng.fixHint || `未检测到 ${formatCompactPath(eng.binaryPath)}，按需安装或挂载路径`
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Add Remote SSH Execution Node Sheet */}
      {addingNode && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setAddingNode(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-sm"
        >
          <form
            onSubmit={handleSaveNode}
            className="cw-popover cw-modal-pop w-full max-w-lg rounded-2xl p-6 text-xs"
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[15px] font-semibold text-[var(--cw-text)]">
                  添加远程 SSH 节点
                </h3>
                <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--cw-text-muted)]">
                  通过 SSH / Tailscale 连接远程机器上的 Claude Code、Codex、Antigravity 或直连 API 引擎，全程走远端机器原生环境
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddingNode(false)}
                className="rounded-lg p-1.5 text-[var(--cw-text-muted)] hover:bg-[var(--cw-surface-hover)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3.5">
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="mb-1 block font-medium text-[var(--cw-text-muted)]">
                    节点名称
                  </label>
                  <input
                    required
                    value={nodeName}
                    onChange={(e) => setNodeName(e.target.value)}
                    placeholder="例如：美国 Mac mini (Claude Max)"
                    className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 outline-none focus:border-[var(--cw-border-strong)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[var(--cw-text-muted)]">
                    最大并发
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={16}
                    value={maxConcurrency}
                    onChange={(e) => setMaxConcurrency(Number(e.target.value))}
                    className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 font-mono tabular-nums outline-none focus:border-[var(--cw-border-strong)]"
                  />
                </div>
              </div>
              <p className="text-[11px] text-[var(--cw-text-faint)]">
                托管个人 Claude / Codex 订阅建议保持并发为 1，自动排队串行执行更稳妥
              </p>

              <div>
                <label className="mb-1 block font-medium text-[var(--cw-text-muted)]">
                  SSH 主机别名或 user@host
                </label>
                <input
                  required
                  value={sshHost}
                  onChange={(e) => setSshHost(e.target.value)}
                  placeholder="例如：us-mac-mini 或 friend@100.x.y.z"
                  className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 font-mono outline-none focus:border-[var(--cw-border-strong)]"
                />
              </div>

              <div>
                <label className="mb-1 block font-medium text-[var(--cw-text-muted)]">
                  远端 Git 仓库绝对路径
                </label>
                <input
                  required
                  value={repoPath}
                  onChange={(e) => setRepoPath(e.target.value)}
                  placeholder="/Users/friend/workspace/covestack"
                  className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 font-mono outline-none focus:border-[var(--cw-border-strong)]"
                />
              </div>

              {draftProbe && (
                <div
                  className={`rounded-xl border p-3.5 ${
                    draftProbe.ok
                      ? 'border-emerald-500/30 bg-emerald-500/8'
                      : 'border-rose-500/30 bg-rose-500/8'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`inline-flex items-center gap-1.5 font-medium ${
                        draftProbe.ok
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {draftProbe.ok ? (
                        <CheckCircle2 className="h-4 w-4" />
                      ) : (
                        <AlertCircle className="h-4 w-4" />
                      )}
                      <span>{draftProbe.ok ? '连接与环境验证通过' : '环境验证未通过'}</span>
                    </span>
                    {draftProbe.branch && (
                      <span className="font-mono text-[11px] text-[var(--cw-text-muted)]">
                        {draftProbe.branch}
                        {draftProbe.headSha ? ` @ ${draftProbe.headSha.slice(0, 7)}` : ''}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-[11.5px] text-[var(--cw-text-muted)]">
                    {draftProbe.message}
                  </p>
                  {draftProbe.engines.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {draftProbe.engines.map((eng) => (
                        <span
                          key={eng.engineType}
                          className={`rounded-md px-2 py-0.5 text-[10.5px] font-medium ${
                            eng.available && eng.signedIn
                              ? toneBadgeClass('ready')
                              : eng.available
                                ? toneBadgeClass('warn')
                                : toneBadgeClass('muted')
                          }`}
                        >
                          {formatCapabilityName(eng.engineType)} ·{' '}
                          {eng.available ? (eng.signedIn ? '已登录' : '未登录') : '未安装'}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="mt-5 flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={!sshHost.trim() || !repoPath.trim() || probingDraft}
                onClick={() => void handleProbeDraftNode()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--cw-border-strong)] bg-[var(--cw-surface)] px-3.5 py-2 font-medium text-[var(--cw-text)] transition hover:bg-[var(--cw-surface-hover)] disabled:opacity-40"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${probingDraft ? 'animate-spin' : ''}`} />
                <span>{probingDraft ? '验证中…' : '测试连接与登录态'}</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAddingNode(false)}
                  className="rounded-lg px-3.5 py-2 text-[var(--cw-text-muted)] hover:bg-[var(--cw-surface-hover)]"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={!canSaveNode || savingNode}
                  title={!canSaveNode ? '请先完成连接与登录态测试' : undefined}
                  className="rounded-lg bg-[var(--cw-text)] px-4 py-2 font-medium text-[var(--cw-bg)] transition hover:opacity-90 disabled:opacity-35"
                >
                  {savingNode ? '保存中…' : '保存节点'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Add Custom Generic CLI Modal */}
      {addingCli && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setAddingCli(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-sm"
        >
          <form
            onSubmit={handleCreateCli}
            className="cw-popover cw-modal-pop w-full max-w-md rounded-2xl p-5 text-xs"
          >
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[var(--cw-text)]">挂载自定义 CLI</h3>
              <button
                type="button"
                onClick={() => setAddingCli(false)}
                className="rounded-lg p-1 text-[var(--cw-text-muted)] hover:bg-[var(--cw-surface-hover)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="mb-1 block text-[var(--cw-text-muted)]">引擎唯一 ID</label>
                <input
                  required
                  value={newId}
                  onChange={(e) => setNewId(e.target.value)}
                  placeholder="opencode-cli"
                  className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 font-mono outline-none focus:border-[var(--cw-border-strong)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[var(--cw-text-muted)]">显示名称</label>
                <input
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="OpenCode / Qwen CLI"
                  className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 outline-none focus:border-[var(--cw-border-strong)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[var(--cw-text-muted)]">
                  可执行命令或脚本路径
                </label>
                <input
                  required
                  value={newBin}
                  onChange={(e) => setNewBin(e.target.value)}
                  placeholder="opencode 或 /usr/local/bin/my-agent"
                  className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 font-mono outline-none focus:border-[var(--cw-border-strong)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[var(--cw-text-muted)]">默认模型标识</label>
                <input
                  value={newModel}
                  onChange={(e) => setNewModel(e.target.value)}
                  className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 font-mono outline-none focus:border-[var(--cw-border-strong)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[var(--cw-text-muted)]">
                  参数模板（支持 {'{{cwd}} {{model}} {{effort}} {{prompt}}'}）
                </label>
                <input
                  value={newTemplate}
                  onChange={(e) => setNewTemplate(e.target.value)}
                  className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 font-mono outline-none focus:border-[var(--cw-border-strong)]"
                />
              </div>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setAddingCli(false)}
                className="rounded-lg px-3.5 py-1.5 text-[var(--cw-text-muted)] hover:bg-[var(--cw-surface-hover)]"
              >
                取消
              </button>
              <button
                type="submit"
                className="rounded-lg bg-[var(--cw-text)] px-4 py-1.5 font-medium text-[var(--cw-bg)] hover:opacity-90"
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
