import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  GitBranch,
  Globe,
  KeyRound,
  Laptop,
  Pencil,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { ApiWireFormat, EngineConfig, ExecNode, NodeProbeResult } from '@coveworker/shared';
import { api } from '../lib/api';
import { useCoveStore } from '../store/useCoveStore';
import { EngineBrandIcon, resolveEngineVendor } from './ui/EngineBrandIcon';

const ENGINE_CAPABILITIES: Record<string, string[]> = {
  claude: ['订阅 CLI', 'MCP', '多轮会话续接'],
  gemini: ['MCP', '浏览器调试', '多模态'],
  codex: ['MCP', '沙箱执行', '代码审查'],
  api: ['HTTP 直连', '内置读写与终端工具', '多轮记忆'],
  catpaw: ['MCP', '多模型路由'],
  dsh: ['Shell 终端', '控制面 HTTP'],
};

interface ApiPreset {
  key: string;
  label: string;
  idPrefix: string;
  name: string;
  apiFormat: ApiWireFormat;
  baseUrl: string;
  models: string[];
  envPlaceholder: string;
}

const API_PRESETS: ApiPreset[] = [
  {
    key: 'anthropic',
    label: 'Anthropic Claude',
    idPrefix: 'anthropic-api',
    name: 'Claude Direct API',
    apiFormat: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    models: ['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-5'],
    envPlaceholder: 'ANTHROPIC_API_KEY',
  },
  {
    key: 'openai',
    label: 'OpenAI',
    idPrefix: 'openai-api',
    name: 'OpenAI Direct API',
    apiFormat: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-5.4', 'gpt-5.4-mini', 'o3'],
    envPlaceholder: 'OPENAI_API_KEY',
  },
  {
    key: 'deepseek',
    label: 'DeepSeek',
    idPrefix: 'deepseek-api',
    name: 'DeepSeek API',
    apiFormat: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    envPlaceholder: 'DEEPSEEK_API_KEY',
  },
  {
    key: 'openrouter',
    label: 'OpenRouter',
    idPrefix: 'openrouter-api',
    name: 'OpenRouter API',
    apiFormat: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    models: [
      'anthropic/claude-sonnet-4.6',
      'openai/gpt-5.4',
      'deepseek/deepseek-chat-v3',
    ],
    envPlaceholder: 'OPENROUTER_API_KEY',
  },
  {
    key: 'gemini-api',
    label: 'Google Gemini',
    idPrefix: 'gemini-api',
    name: 'Gemini Direct API',
    apiFormat: 'openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    models: ['gemini-2.5-pro', 'gemini-2.5-flash'],
    envPlaceholder: 'GEMINI_API_KEY',
  },
  {
    key: 'custom',
    label: '自定义中转 / 本地接口',
    idPrefix: 'custom-api',
    name: '自定义 API 节点',
    apiFormat: 'openai',
    baseUrl: 'https://api.example.com/v1',
    models: ['claude-sonnet-4-6', 'gpt-5.4'],
    envPlaceholder: 'CUSTOM_API_KEY',
  },
];

const BUILTIN_IDS = new Set(['claude', 'codex', 'gemini', 'catpaw', 'dsh', 'mock']);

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
    roles,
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

  // Direct API Engine Modal State (Create & Edit)
  const [apiModalOpen, setApiModalOpen] = useState(false);
  const [editingApiEngine, setEditingApiEngine] = useState<EngineConfig | null>(null);
  const [selectedPresetKey, setSelectedPresetKey] = useState<string>('anthropic');
  const [apiId, setApiId] = useState('anthropic-api');
  const [apiName, setApiName] = useState('Claude Direct API');
  const [apiFormat, setApiFormat] = useState<ApiWireFormat>('anthropic');
  const [apiBaseUrl, setApiBaseUrl] = useState('https://api.anthropic.com');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [apiKeyEnv, setApiKeyEnv] = useState('');
  const [apiModelsText, setApiModelsText] = useState(
    'claude-sonnet-4-6, claude-opus-4-6, claude-haiku-4-5'
  );
  const [bindRoleTarget, setBindRoleTarget] = useState<'none' | 'backend' | 'pmo' | 'all_coding'>(
    'none'
  );
  const [probingApi, setProbingApi] = useState(false);
  const [apiProbeResult, setApiProbeResult] = useState<{
    ok: boolean;
    message: string;
    endpoint?: string;
  } | null>(null);
  const [savingApi, setSavingApi] = useState(false);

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

  const applyApiPreset = (preset: ApiPreset) => {
    setSelectedPresetKey(preset.key);
    setEditingApiEngine(null);
    const exists = engines.some((e) => e.id === preset.idPrefix);
    const nextId = exists
      ? `${preset.idPrefix}-${Math.floor(100 + Math.random() * 900)}`
      : preset.idPrefix;
    setApiId(nextId);
    setApiName(preset.name);
    setApiFormat(preset.apiFormat);
    setApiBaseUrl(preset.baseUrl);
    setApiKeyInput('');
    setApiKeyEnv('');
    setApiModelsText(preset.models.join(', '));
    setApiProbeResult(null);
  };

  const openCreateApiModal = (presetKey = 'anthropic') => {
    const preset = API_PRESETS.find((p) => p.key === presetKey) || API_PRESETS[0];
    applyApiPreset(preset);
    setBindRoleTarget('none');
    setApiModalOpen(true);
  };

  const openEditApiModal = (eng: EngineConfig) => {
    setEditingApiEngine(eng);
    setSelectedPresetKey('custom');
    setApiId(eng.id);
    setApiName(eng.name);
    const fmt =
      (eng.envVars?.COVE_API_FORMAT as ApiWireFormat | undefined) ||
      (/anthropic\.com/i.test(eng.binaryPath) ? 'anthropic' : 'openai');
    setApiFormat(fmt === 'anthropic' ? 'anthropic' : 'openai');
    setApiBaseUrl(eng.envVars?.COVE_API_BASE_URL || eng.binaryPath || '');
    setApiKeyInput('');
    setApiKeyEnv(eng.envVars?.COVE_API_KEY_ENV || '');
    setApiModelsText(
      (eng.availableModels.length > 0 ? eng.availableModels : [eng.defaultModel]).join(', ')
    );
    setBindRoleTarget('none');
    setApiProbeResult(null);
    setApiModalOpen(true);
  };

  const parseModelsList = (): string[] => {
    const list = apiModelsText
      .split(/[,，\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    return list.length > 0 ? Array.from(new Set(list)) : ['default'];
  };

  const handleProbeApi = async () => {
    const models = parseModelsList();
    if (!apiBaseUrl.trim() || probingApi) return;
    setProbingApi(true);
    setApiProbeResult(null);
    try {
      const res = await api.probeApiEngine({
        apiFormat,
        baseUrl: apiBaseUrl.trim(),
        apiKey: apiKeyInput.trim() || undefined,
        apiKeyEnv: apiKeyEnv.trim() || undefined,
        engineId: editingApiEngine?.id,
        model: models[0],
      });
      setApiProbeResult({
        ok: res.ok,
        message: res.message,
        endpoint: res.endpoint,
      });
      if (res.ok) {
        showToast(res.message);
      }
    } catch (err) {
      setApiProbeResult({
        ok: false,
        message: err instanceof Error ? err.message : '连接测试失败',
      });
    } finally {
      setProbingApi(false);
    }
  };

  const handleSaveApiEngine = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingApi) return;
    const models = parseModelsList();
    const defaultModel = models[0];
    const cleanUrl = apiBaseUrl.trim().replace(/\/+$/, '');
    const envVars: Record<string, string> = {
      COVE_API_FORMAT: apiFormat,
      COVE_API_BASE_URL: cleanUrl,
      ...(apiKeyEnv.trim() ? { COVE_API_KEY_ENV: apiKeyEnv.trim() } : {}),
      ...(apiKeyInput.trim() ? { COVE_API_KEY: apiKeyInput.trim() } : {}),
    };

    setSavingApi(true);
    try {
      let targetEngineId = apiId.trim().toLowerCase();
      if (editingApiEngine) {
        targetEngineId = editingApiEngine.id;
        await api.updateEngine(editingApiEngine.id, {
          name: apiName.trim(),
          binaryPath: cleanUrl,
          defaultModel,
          availableModels: models,
          argsTemplate: apiFormat,
          envVars,
        });
      } else {
        await api.createEngine({
          id: targetEngineId,
          name: apiName.trim(),
          type: 'api',
          binaryPath: cleanUrl,
          defaultModel,
          defaultEffort: 'medium',
          availableModels: models,
          availableEfforts: ['low', 'medium', 'high'],
          argsTemplate: apiFormat,
          envVars,
        });
      }

      if (bindRoleTarget !== 'none') {
        const targetRoleIds =
          bindRoleTarget === 'backend'
            ? ['role-backend']
            : bindRoleTarget === 'pmo'
              ? ['role-pmo']
              : ['role-pmo', 'role-backend', 'role-frontend', 'role-reviewer'];
        await Promise.all(
          roles
            .filter((r) => targetRoleIds.includes(r.id))
            .map((r) =>
              api.updateRole(r.id, {
                primaryEngineId: targetEngineId,
                primaryModel: defaultModel,
              })
            )
        );
        await refreshRoles();
      }

      setApiModalOpen(false);
      setEditingApiEngine(null);
      setApiKeyInput('');
      await refreshEnginesAndQuota();
      showToast(
        editingApiEngine
          ? `已更新直连 API「${apiName.trim()}」`
          : `已接入直连 API「${apiName.trim()}」`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存直连 API 失败');
    } finally {
      setSavingApi(false);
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
            onClick={() => openCreateApiModal('anthropic')}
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
          {/* Section 1: Direct API Engines (Zero CLI install required) */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <div className="flex items-baseline gap-2">
                <h2 className="text-[13px] font-semibold text-[var(--cw-text)]">直连 API 引擎</h2>
                <span className="text-xs text-[var(--cw-text-faint)]">
                  无需安装 CLI，通过 Base URL + API Key 直接读写隔离工作树与运行测试
                </span>
              </div>
              <button
                type="button"
                onClick={() => openCreateApiModal('anthropic')}
                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--cw-text-muted)] transition hover:text-[var(--cw-text)]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>新建 API 连接</span>
              </button>
            </div>

            {apiEngines.length === 0 ? (
              <div className="cw-glass flex flex-wrap items-center justify-between gap-3 rounded-2xl px-5 py-4 text-xs">
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--cw-border)] bg-[var(--cw-card-soft)] text-[var(--cw-text-muted)]">
                    <Globe className="h-4 w-4" strokeWidth={1.75} />
                  </div>
                  <div>
                    <div className="text-[13px] font-medium text-[var(--cw-text)]">
                      通过 API Key 直接连接大模型
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-[var(--cw-text-faint)]">
                      内置文件检索、编辑、新建与终端执行工具，支持官方接口与任意兼容中转站
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {API_PRESETS.slice(0, 5).map((preset) => (
                    <button
                      key={preset.key}
                      type="button"
                      onClick={() => openCreateApiModal(preset.key)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--cw-border-strong)] bg-[var(--cw-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--cw-text)] transition hover:bg-[var(--cw-surface-hover)]"
                    >
                      <EngineBrandIcon
                        vendor={resolveEngineVendor({
                          id: preset.key,
                          name: preset.label,
                          baseUrl: preset.baseUrl,
                          type: 'api',
                        })}
                        size={13}
                        className="text-[var(--cw-text-muted)]"
                      />
                      <span>+ {preset.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="cw-glass divide-y divide-[var(--cw-border)] overflow-hidden rounded-2xl">
                {apiEngines.map((eng) => {
                  const health = HEALTH_LABEL[eng.healthStatus] || HEALTH_LABEL.missing;
                  const q = quotaMap.get(eng.id);
                  const hasUsage =
                    Boolean(q) && (q!.window3hUsedTokens > 0 || q!.window7dUsedTokens > 0);
                  const fmt =
                    eng.envVars?.COVE_API_FORMAT === 'anthropic' ? 'Anthropic 协议' : 'OpenAI 兼容';
                  const keyHint = eng.envVars?.COVE_API_KEY_HINT;
                  const keyEnv = eng.envVars?.COVE_API_KEY_ENV;

                  return (
                    <div
                      key={eng.id}
                      className="flex items-center justify-between gap-4 px-5 py-3.5 text-xs transition hover:bg-[var(--cw-surface-hover)]/45"
                    >
                      <div className="flex min-w-0 items-start gap-3.5">
                        <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--cw-border)] bg-[var(--cw-card-soft)] text-[var(--cw-text)]">
                          <EngineBrandIcon
                            vendor={resolveEngineVendor({
                              id: eng.id,
                              type: eng.type,
                              name: eng.name,
                              baseUrl: eng.envVars?.COVE_API_BASE_URL,
                            })}
                            size={17}
                          />
                        </div>

                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[13.5px] font-medium text-[var(--cw-text)]">
                              {eng.name}
                            </span>
                            <span
                              className={`rounded-md px-1.5 py-0.5 text-[10.5px] font-medium ${toneBadgeClass(
                                health.tone
                              )}`}
                            >
                              {health.label}
                            </span>
                            <span className="rounded-md border border-[var(--cw-border)] px-1.5 py-0.5 text-[10.5px] text-[var(--cw-text-muted)]">
                              {fmt}
                            </span>
                            <span className="font-mono text-[11px] text-[var(--cw-text-faint)]">
                              默认 {eng.defaultModel}
                            </span>
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--cw-text-muted)]">
                            <span className="max-w-[340px] truncate font-mono text-[var(--cw-text-faint)]">
                              {eng.envVars?.COVE_API_BASE_URL || eng.binaryPath}
                            </span>
                            {keyHint && (
                              <>
                                <span className="text-[var(--cw-text-faint)]">·</span>
                                <span className="font-mono text-[11px] text-[var(--cw-text-faint)]">
                                  密钥 {keyHint}
                                </span>
                              </>
                            )}
                            {!keyHint && keyEnv && (
                              <>
                                <span className="text-[var(--cw-text-faint)]">·</span>
                                <span className="font-mono text-[11px] text-[var(--cw-text-faint)]">
                                  ${keyEnv}
                                </span>
                              </>
                            )}
                            {eng.healthStatus !== 'ok' && eng.fixHint && (
                              <>
                                <span className="text-[var(--cw-text-faint)]">·</span>
                                <span>{eng.fixHint}</span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {hasUsage && q && (
                          <span className="font-mono text-[11px] tabular-nums text-[var(--cw-text-muted)]">
                            3h {(q.window3hUsedTokens / 1000).toFixed(1)}k · 7d{' '}
                            {(q.window7dUsedTokens / 1000).toFixed(1)}k
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => openEditApiModal(eng)}
                          title="编辑接口地址、模型或密钥"
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--cw-border)] bg-[var(--cw-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--cw-text)] transition hover:bg-[var(--cw-surface-hover)]"
                        >
                          <Pencil className="h-3 w-3 text-[var(--cw-text-muted)]" />
                          <span>编辑</span>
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
                  );
                })}
              </div>
            )}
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

      {/* Add / Edit Direct API Engine Sheet */}
      {apiModalOpen && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setApiModalOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-sm"
        >
          <form
            onSubmit={handleSaveApiEngine}
            className="cw-popover cw-modal-pop w-full max-w-xl rounded-2xl p-6 text-xs"
          >
            <div className="mb-4 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[15px] font-semibold text-[var(--cw-text)]">
                  {editingApiEngine ? `编辑直连 API · ${editingApiEngine.name}` : '添加直连 API 引擎'}
                </h3>
                <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--cw-text-muted)]">
                  支持 Anthropic 官方与兼容中转站（/v1/messages）、OpenAI / DeepSeek / OpenRouter / Gemini 兼容接口（/v1/chat/completions），自带隔离工作树读写与终端工具集
                </p>
              </div>
              <button
                type="button"
                onClick={() => setApiModalOpen(false)}
                className="rounded-lg p-1.5 text-[var(--cw-text-muted)] hover:bg-[var(--cw-surface-hover)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {!editingApiEngine && (
              <div className="mb-4">
                <div className="mb-1.5 text-[11px] font-medium text-[var(--cw-text-muted)]">
                  快速填入服务商模板
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {API_PRESETS.map((preset) => (
                    <button
                      key={preset.key}
                      type="button"
                      onClick={() => applyApiPreset(preset)}
                      className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                        selectedPresetKey === preset.key
                          ? 'border-[var(--cw-text)] bg-[var(--cw-text)] text-[var(--cw-bg)]'
                          : 'border-[var(--cw-border)] bg-[var(--cw-surface)] text-[var(--cw-text-muted)] hover:border-[var(--cw-border-strong)] hover:text-[var(--cw-text)]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1 block font-medium text-[var(--cw-text-muted)]">
                    显示名称
                  </label>
                  <input
                    required
                    value={apiName}
                    onChange={(e) => setApiName(e.target.value)}
                    placeholder="例如：Claude Direct API"
                    className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 outline-none focus:border-[var(--cw-border-strong)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[var(--cw-text-muted)]">
                    引擎唯一 ID
                  </label>
                  <input
                    required
                    disabled={Boolean(editingApiEngine)}
                    value={apiId}
                    onChange={(e) => setApiId(e.target.value)}
                    placeholder="anthropic-api"
                    className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 font-mono outline-none focus:border-[var(--cw-border-strong)] disabled:opacity-55"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block font-medium text-[var(--cw-text-muted)]">
                    协议类型
                  </label>
                  <div className="grid grid-cols-2 rounded-xl border border-[var(--cw-border)] bg-[var(--cw-card-soft)] p-0.5">
                    <button
                      type="button"
                      onClick={() => setApiFormat('anthropic')}
                      className={`rounded-lg py-1.5 text-[11px] font-medium transition ${
                        apiFormat === 'anthropic'
                          ? 'bg-[var(--cw-surface-strong)] text-[var(--cw-text)] shadow-xs'
                          : 'text-[var(--cw-text-muted)] hover:text-[var(--cw-text)]'
                      }`}
                    >
                      Anthropic
                    </button>
                    <button
                      type="button"
                      onClick={() => setApiFormat('openai')}
                      className={`rounded-lg py-1.5 text-[11px] font-medium transition ${
                        apiFormat === 'openai'
                          ? 'bg-[var(--cw-surface-strong)] text-[var(--cw-text)] shadow-xs'
                          : 'text-[var(--cw-text-muted)] hover:text-[var(--cw-text)]'
                      }`}
                    >
                      OpenAI 兼容
                    </button>
                  </div>
                </div>

                <div className="sm:col-span-2">
                  <label className="mb-1 block font-medium text-[var(--cw-text-muted)]">
                    API Base URL
                  </label>
                  <input
                    required
                    value={apiBaseUrl}
                    onChange={(e) => setApiBaseUrl(e.target.value)}
                    placeholder={
                      apiFormat === 'anthropic'
                        ? 'https://api.anthropic.com'
                        : 'https://api.openai.com/v1'
                    }
                    className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 font-mono outline-none focus:border-[var(--cw-border-strong)]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="mb-1 block font-medium text-[var(--cw-text-muted)]">
                    API Key（加密脱敏落库，接口不回显明文）
                  </label>
                  <input
                    type="password"
                    autoComplete="off"
                    value={apiKeyInput}
                    onChange={(e) => setApiKeyInput(e.target.value)}
                    placeholder={
                      editingApiEngine?.envVars?.COVE_API_KEY_HINT
                        ? `已保存 (${editingApiEngine.envVars.COVE_API_KEY_HINT})，留空则保持原密钥`
                        : 'sk-...'
                    }
                    className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 font-mono outline-none focus:border-[var(--cw-border-strong)]"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-[var(--cw-text-muted)]">
                    或读环境变量（可选）
                  </label>
                  <input
                    value={apiKeyEnv}
                    onChange={(e) => setApiKeyEnv(e.target.value)}
                    placeholder={
                      API_PRESETS.find((p) => p.key === selectedPresetKey)?.envPlaceholder ||
                      'ANTHROPIC_API_KEY'
                    }
                    className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 font-mono outline-none focus:border-[var(--cw-border-strong)]"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block font-medium text-[var(--cw-text-muted)]">
                  可用模型（逗号分隔，首项作为默认模型）
                </label>
                <input
                  required
                  value={apiModelsText}
                  onChange={(e) => setApiModelsText(e.target.value)}
                  placeholder="claude-sonnet-4-6, claude-opus-4-6"
                  className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 font-mono outline-none focus:border-[var(--cw-border-strong)]"
                />
              </div>

              <div>
                <label className="mb-1 block font-medium text-[var(--cw-text-muted)]">
                  保存后快捷绑定至 Genie 角色
                </label>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {[
                    { key: 'none' as const, label: '暂不修改角色' },
                    { key: 'backend' as const, label: '后端大师' },
                    { key: 'pmo' as const, label: '主工作台 (项目经理)' },
                    { key: 'all_coding' as const, label: '全部编码 Genie' },
                  ].map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setBindRoleTarget(opt.key)}
                      className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                        bindRoleTarget === opt.key
                          ? 'border-[var(--cw-text)] bg-[var(--cw-active-pill)] text-[var(--cw-text)]'
                          : 'border-[var(--cw-border)] bg-[var(--cw-surface)] text-[var(--cw-text-muted)] hover:text-[var(--cw-text)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {apiProbeResult && (
                <div
                  className={`rounded-xl border p-3 ${
                    apiProbeResult.ok
                      ? 'border-emerald-500/30 bg-emerald-500/8'
                      : 'border-rose-500/30 bg-rose-500/8'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-medium">
                    {apiProbeResult.ok ? (
                      <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <AlertCircle className="h-4 w-4 text-rose-600 dark:text-rose-400" />
                    )}
                    <span
                      className={
                        apiProbeResult.ok
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }
                    >
                      {apiProbeResult.message}
                    </span>
                  </div>
                  {apiProbeResult.endpoint && (
                    <div className="mt-1 truncate font-mono text-[10.5px] text-[var(--cw-text-faint)]">
                      POST {apiProbeResult.endpoint}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="mt-5 flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={!apiBaseUrl.trim() || probingApi}
                onClick={() => void handleProbeApi()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--cw-border-strong)] bg-[var(--cw-surface)] px-3.5 py-2 font-medium text-[var(--cw-text)] transition hover:bg-[var(--cw-surface-hover)] disabled:opacity-40"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${probingApi ? 'animate-spin' : ''}`} />
                <span>{probingApi ? '连接测试中…' : '测试 API 连通性'}</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setApiModalOpen(false)}
                  className="rounded-lg px-3.5 py-2 text-[var(--cw-text-muted)] hover:bg-[var(--cw-surface-hover)]"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={!apiName.trim() || !apiBaseUrl.trim() || savingApi}
                  className="rounded-lg bg-[var(--cw-text)] px-4 py-2 font-medium text-[var(--cw-bg)] transition hover:opacity-90 disabled:opacity-35"
                >
                  {savingApi ? '保存中…' : editingApiEngine ? '保存更新' : '保存并启用'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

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
