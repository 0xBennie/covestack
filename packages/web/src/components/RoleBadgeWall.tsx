import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Eye,
  Plus,
  Share2,
  Shield,
  SlidersHorizontal,
  Terminal,
  Users,
  X,
} from 'lucide-react';
import type {
  CliInjectionPreview,
  EngineConfig,
  FallbackTarget,
  Role,
  RolePermission,
} from '@coveworker/shared';
import { api } from '../lib/api';
import { useCoveStore } from '../store/useCoveStore';
import { MascotAvatar } from './MascotAvatar';
import { ColorSwatchPicker } from './ui/ColorSwatchPicker';
import { GlassSelect } from './ui/GlassSelect';

export const RoleBadgeWall: React.FC = () => {
  const {
    roles,
    engines,
    activeRuns,
    publishedAgents,
    openShareModal,
    editingRole,
    setEditingRole,
    creatingRole,
    setCreatingRole,
    setSetupWizardStep,
    refreshRoles,
    showToast,
  } = useCoveStore();

  const engineMap = new Map(engines.map((e) => [e.id, e]));
  const busyRoleIds = new Set(activeRuns.map((r) => r.roleId));
  const publishedRoleIds = new Set(
    publishedAgents.filter((a) => a.enabled).map((a) => a.roleId)
  );

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <header className="flex shrink-0 items-center justify-between gap-4 border-b border-[var(--cw-border)] px-8 py-4">
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <h1 className="text-[15px] font-semibold tracking-tight text-[var(--cw-text)]">
              Agents
            </h1>
            <span className="text-xs text-[var(--cw-text-faint)]">{roles.length} 个角色</span>
          </div>
          <p className="mt-0.5 truncate text-xs text-[var(--cw-text-muted)]">
            配置各工程角色的默认 CLI 引擎（含 Claude Code / Codex / Antigravity）、工作树权限与团队共享
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2 whitespace-nowrap">
          <button
            type="button"
            onClick={() => setSetupWizardStep(2)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--cw-border-strong)] bg-[var(--cw-surface)] px-3 py-1.5 text-xs font-medium text-[var(--cw-text)] transition hover:bg-[var(--cw-surface-hover)]"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--cw-text-muted)]" />
            <span>自动匹配引擎</span>
          </button>
          <button
            type="button"
            onClick={() => openShareModal({ tab: 'publish' })}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--cw-border-strong)] bg-[var(--cw-surface)] px-3 py-1.5 text-xs font-medium text-[var(--cw-text)] transition hover:bg-[var(--cw-surface-hover)]"
          >
            <Users className="h-3.5 w-3.5 text-[var(--cw-text-muted)]" />
            <span>共享与成员凭证</span>
          </button>
          <button
            type="button"
            onClick={() => setCreatingRole(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--cw-text)] px-3.5 py-1.5 text-xs font-medium text-[var(--cw-bg)] transition hover:opacity-90"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>新建 Agent</span>
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-8 py-6">
        <div className="mx-auto grid max-w-6xl grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
          {roles.map((role) => {
            const eng = engineMap.get(role.primaryEngineId);
            const isBusy = busyRoleIds.has(role.id);
            const isShared = publishedRoleIds.has(role.id);

            return (
              <div
                key={role.id}
                onClick={() => setEditingRole(role)}
                className="cw-glass group flex cursor-pointer flex-col justify-between rounded-2xl p-4 transition hover:border-[var(--cw-border-strong)]"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <MascotAvatar
                        avatarKey={role.avatarKey}
                        accentColor={role.accentColor}
                        size={38}
                        working={isBusy}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[14px] font-semibold tracking-tight text-[var(--cw-text)]">
                            {role.name}
                          </span>
                          {role.isCoordinator && (
                            <span className="rounded-md bg-[var(--cw-active-pill)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--cw-active-pill-text)]">
                              主控
                            </span>
                          )}
                          {isBusy && (
                            <span className="rounded-md bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                              运行中
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 truncate text-[11.5px] text-[var(--cw-text-faint)]">
                          @{role.slug} · {role.title}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      title="发布或管理团队共享配额"
                      onClick={(e) => {
                        e.stopPropagation();
                        openShareModal({ tab: 'publish', roleId: role.id });
                      }}
                      className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                        isShared
                          ? 'bg-[var(--cw-active-pill)] text-[var(--cw-text)]'
                          : 'text-[var(--cw-text-faint)] opacity-0 group-hover:opacity-100 hover:bg-[var(--cw-surface-hover)] hover:text-[var(--cw-text)]'
                      }`}
                    >
                      <Share2 className="h-3 w-3" />
                      <span>{isShared ? '已共享' : '共享'}</span>
                    </button>
                  </div>

                  <p className="mt-3 line-clamp-2 min-h-[36px] text-[12px] leading-relaxed text-[var(--cw-text-muted)]">
                    {role.description}
                  </p>
                </div>

                <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-[var(--cw-border)] pt-2.5 text-[11px]">
                  <span className="truncate font-mono text-[var(--cw-text-muted)]">
                    {eng?.name || role.primaryEngineId} · {role.primaryModel}
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5 text-[var(--cw-text-faint)]">
                    <span>{role.permission === 'read_only' ? '只读' : '独立分支'}</span>
                    {(role.skillNames?.length ?? 0) > 0 && (
                      <>
                        <span>·</span>
                        <span>{role.skillNames.length} skills</span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {(editingRole || creatingRole) && (
        <RoleEditorModal
          role={editingRole}
          engines={engines}
          onClose={() => {
            setEditingRole(null);
            setCreatingRole(false);
          }}
          onSaved={async () => {
            setEditingRole(null);
            setCreatingRole(false);
            await refreshRoles();
            showToast('Agent 配置已更新');
          }}
        />
      )}
    </div>
  );
};

interface RoleEditorModalProps {
  role: Role | null;
  engines: EngineConfig[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}

const AVATAR_KEYS = [
  { key: 'pmo', label: '总控罗盘' },
  { key: 'idea', label: '方案透镜' },
  { key: 'frontend', label: '界面网格' },
  { key: 'backend', label: '终端服务' },
  { key: 'reviewer', label: '差异审查' },
  { key: 'tester', label: '验证校验' },
  { key: 'copywriter', label: '文档排版' },
  { key: 'researcher', label: '源码检索' },
  { key: 'checker', label: '边界核查' },
];

const RoleEditorModal: React.FC<RoleEditorModalProps> = ({
  role,
  engines,
  onClose,
  onSaved,
}) => {
  const { skills, activeProjectId, showToast } = useCoveStore();
  const isNew = !role;
  const [name, setName] = useState(role?.name || '');
  const [slug, setSlug] = useState(role?.slug || '');
  const [title, setTitle] = useState(role?.title || '');
  const [avatarKey, setAvatarKey] = useState(role?.avatarKey || 'backend');
  const [accentColor, setAccentColor] = useState(role?.accentColor || '#334155');
  const [permission, setPermission] = useState<RolePermission>(role?.permission || 'read_only');
  const [description, setDescription] = useState(role?.description || '');
  const [systemPrompt, setSystemPrompt] = useState(role?.systemPrompt || '');
  const [primaryEngineId, setPrimaryEngineId] = useState(role?.primaryEngineId || 'claude');
  const [primaryModel, setPrimaryModel] = useState(role?.primaryModel || 'claude-sonnet-4-6');
  const [primaryEffort, setPrimaryEffort] = useState(role?.primaryEffort || 'medium');
  const [fallbackChain, setFallbackChain] = useState<FallbackTarget[]>(role?.fallbackChain || []);
  const [skillNames, setSkillNames] = useState<string[]>(role?.skillNames || []);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [injectionPreview, setInjectionPreview] = useState<CliInjectionPreview | null>(null);
  const [saving, setSaving] = useState(false);

  const toggleSkill = (skillName: string) => {
    setSkillNames((prev) =>
      prev.includes(skillName) ? prev.filter((x) => x !== skillName) : [...prev, skillName]
    );
  };

  const toggleInjectionPreview = async () => {
    if (!role) return;
    const nextOpen = !previewOpen;
    setPreviewOpen(nextOpen);
    if (nextOpen && !injectionPreview) {
      setPreviewLoading(true);
      try {
        const res = await api.getRoleInjectionPreview(role.id, activeProjectId);
        setInjectionPreview(res);
      } catch (err) {
        showToast(err instanceof Error ? err.message : '加载 CLI 注入预览失败');
      } finally {
        setPreviewLoading(false);
      }
    }
  };

  const selectedEngine = engines.find((e) => e.id === primaryEngineId) || engines[0];

  const handleEngineChange = (nextEngineId: string) => {
    setPrimaryEngineId(nextEngineId);
    const eng = engines.find((e) => e.id === nextEngineId);
    if (eng) {
      setPrimaryModel(eng.defaultModel);
      setPrimaryEffort(eng.defaultEffort);
    }
  };

  const addFallback = () => {
    const alt = engines.find((e) => e.id !== primaryEngineId) || engines[0];
    if (!alt) return;
    setFallbackChain([
      ...fallbackChain,
      { engineId: alt.id, model: alt.defaultModel, effort: alt.defaultEffort },
    ]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (isNew) {
        await api.createRole({
          slug: slug.trim().toLowerCase(),
          name: name.trim(),
          title: title.trim() || name.trim(),
          avatarKey,
          accentColor,
          permission,
          description: description.trim(),
          systemPrompt: systemPrompt.trim(),
          primaryEngineId,
          primaryModel,
          primaryEffort,
          fallbackChain,
          skillNames,
          isCoordinator: false,
        });
      } else {
        await api.updateRole(role.id, {
          name: name.trim(),
          title: title.trim(),
          avatarKey,
          accentColor,
          permission,
          description: description.trim(),
          systemPrompt: systemPrompt.trim(),
          primaryEngineId,
          primaryModel,
          primaryEffort,
          fallbackChain,
          skillNames,
        });
      }
      await onSaved();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-sm"
    >
      <form
        onSubmit={handleSubmit}
        className="cw-popover cw-modal-pop flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--cw-border)] px-6 py-4">
          <div className="flex items-center gap-3">
            <MascotAvatar avatarKey={avatarKey} accentColor={accentColor} size={36} />
            <div>
              <h3 className="text-sm font-semibold text-[var(--cw-text)]">
                {isNew ? '新建 Agent' : `编辑 Agent · ${role.name}`}
              </h3>
              <p className="text-[11px] text-[var(--cw-text-muted)]">
                配置默认 CLI 引擎（如 Claude Code / Codex）、模型、工作树权限与降级链
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--cw-text-muted)] hover:bg-[var(--cw-surface-hover)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-[var(--cw-text-muted)]">Agent 名称</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：架构工程"
                className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 outline-none focus:border-[var(--cw-border-strong)]"
              />
            </div>
            {isNew ? (
              <div>
                <label className="mb-1 block text-[var(--cw-text-muted)]">@调用标识 (slug)</label>
                <input
                  required
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder="architect"
                  className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 font-mono outline-none focus:border-[var(--cw-border-strong)]"
                />
              </div>
            ) : (
              <div>
                <label className="mb-1 block text-[var(--cw-text-muted)]">职责副标题</label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 outline-none focus:border-[var(--cw-border-strong)]"
                />
              </div>
            )}
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block text-[var(--cw-text-muted)]">图标样式</label>
              <GlassSelect
                className="w-full"
                value={avatarKey}
                onChange={setAvatarKey}
                options={AVATAR_KEYS.map((a) => ({
                  value: a.key,
                  label: a.label,
                  icon: <MascotAvatar avatarKey={a.key} accentColor={accentColor} size={18} />,
                }))}
              />
            </div>
            <div>
              <label className="mb-1 block text-[var(--cw-text-muted)]">代码仓库权限</label>
              <GlassSelect
                className="w-full"
                value={permission}
                onChange={(v) => setPermission(v as RolePermission)}
                options={[
                  { value: 'read_only', label: '只读（审查 / 顾问）' },
                  { value: 'worktree_write', label: '独立分支可写' },
                  { value: 'full_write', label: '当前工作区可写' },
                ]}
              />
            </div>
            <div>
              <label className="mb-1 block text-[var(--cw-text-muted)]">标识色</label>
              <ColorSwatchPicker value={accentColor} onChange={setAccentColor} />
            </div>
          </div>

          <div className="rounded-xl border border-[var(--cw-border)] bg-[var(--cw-card-soft)] p-3.5">
            <div className="mb-2.5 font-medium text-[var(--cw-text)]">
              首选 CLI 引擎、模型与推理档位
            </div>
            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="mb-1 block text-[11px] text-[var(--cw-text-muted)]">CLI 引擎</label>
                <GlassSelect
                  className="w-full"
                  size="sm"
                  value={primaryEngineId}
                  onChange={handleEngineChange}
                  options={engines
                    .filter((e) => e.id !== 'mock' || primaryEngineId === 'mock')
                    .map((eng) => ({
                      value: eng.id,
                      label: eng.name,
                      badge: eng.healthStatus === 'ok' ? '就绪' : undefined,
                    }))}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-[var(--cw-text-muted)]">模型</label>
                <GlassSelect
                  className="w-full"
                  size="sm"
                  value={primaryModel}
                  onChange={setPrimaryModel}
                  options={(selectedEngine?.availableModels.length
                    ? selectedEngine.availableModels
                    : [primaryModel]
                  ).map((m) => ({ value: m, label: m }))}
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-[var(--cw-text-muted)]">
                  推理强度
                </label>
                <GlassSelect
                  className="w-full"
                  size="sm"
                  value={primaryEffort}
                  onChange={setPrimaryEffort}
                  options={(selectedEngine?.availableEfforts.length
                    ? selectedEngine.availableEfforts
                    : ['low', 'medium', 'high', 'xhigh']
                  ).map((ef) => ({ value: ef, label: ef }))}
                />
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[var(--cw-border)] bg-[var(--cw-card-soft)] p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-medium text-[var(--cw-text)]">
                <Shield className="h-3.5 w-3.5 text-[var(--cw-text-muted)]" />
                限流与故障自动备选链
              </span>
              <button
                type="button"
                onClick={addFallback}
                className="rounded-lg border border-[var(--cw-border-strong)] bg-[var(--cw-surface)] px-2 py-0.5 text-[11px] hover:bg-[var(--cw-surface-hover)]"
              >
                + 添加备选
              </button>
            </div>
            {fallbackChain.length === 0 ? (
              <p className="text-[11px] text-[var(--cw-text-faint)]">
                未配置额外备选链
              </p>
            ) : (
              <div className="space-y-2">
                {fallbackChain.map((fb, idx) => {
                  const fbEng = engines.find((e) => e.id === fb.engineId);
                  return (
                    <div key={idx} className="flex items-center gap-2">
                      <span className="w-5 text-center font-mono text-[11px] text-[var(--cw-text-faint)]">
                        {idx + 1}
                      </span>
                      <GlassSelect
                        className="min-w-0 flex-1"
                        size="sm"
                        value={fb.engineId}
                        onChange={(val) => {
                          const nextEng = engines.find((x) => x.id === val);
                          const copy = [...fallbackChain];
                          copy[idx] = {
                            engineId: val,
                            model: nextEng?.defaultModel || 'default',
                            effort: nextEng?.defaultEffort || 'medium',
                          };
                          setFallbackChain(copy);
                        }}
                        options={engines.map((eng) => ({
                          value: eng.id,
                          label: eng.name,
                        }))}
                      />
                      <GlassSelect
                        className="w-40"
                        size="sm"
                        value={fb.model || fbEng?.defaultModel || 'default'}
                        onChange={(val) => {
                          const copy = [...fallbackChain];
                          copy[idx] = { ...copy[idx], model: val };
                          setFallbackChain(copy);
                        }}
                        options={(fbEng?.availableModels.length
                          ? fbEng.availableModels
                          : [fb.model || 'default']
                        ).map((m) => ({ value: m, label: m }))}
                      />
                      <GlassSelect
                        className="w-24"
                        size="sm"
                        value={fb.effort || fbEng?.defaultEffort || 'medium'}
                        onChange={(val) => {
                          const copy = [...fallbackChain];
                          copy[idx] = { ...copy[idx], effort: val };
                          setFallbackChain(copy);
                        }}
                        options={['low', 'medium', 'high', 'xhigh'].map((ef) => ({
                          value: ef,
                          label: ef,
                        }))}
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setFallbackChain(fallbackChain.filter((_, i) => i !== idx))
                        }
                        className="rounded-lg p-1 text-[var(--cw-text-faint)] hover:bg-rose-500/12 hover:text-rose-500"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div>
            <label className="mb-1 block text-[var(--cw-text-muted)]">职责简述</label>
            <input
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 outline-none focus:border-[var(--cw-border-strong)]"
            />
          </div>

          <div>
            <label className="mb-1 block text-[var(--cw-text-muted)]">系统提示词 (System Prompt)</label>
            <textarea
              required
              rows={4}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 leading-relaxed outline-none focus:border-[var(--cw-border-strong)]"
            />
          </div>

          <div className="rounded-xl border border-[var(--cw-border)] bg-[var(--cw-card-soft)] p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-medium text-[var(--cw-text)]">
                绑定 Skills ({skillNames.length} 已选)
              </span>
              <span className="text-[10.5px] text-[var(--cw-text-faint)]">
                按需渐进加载 SKILL.md
              </span>
            </div>
            {skills.length === 0 ? (
              <p className="text-[11px] text-[var(--cw-text-faint)]">
                暂无已扫描 Skill，仍可在会话中通过 /skill-name 调用
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                {skills.map((sk) => {
                  const selected = skillNames.includes(sk.name);
                  return (
                    <button
                      key={`${sk.source}:${sk.name}`}
                      type="button"
                      onClick={() => toggleSkill(sk.name)}
                      title={sk.description}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 font-mono text-[11px] transition ${
                        selected
                          ? 'border-[var(--cw-text)] bg-[var(--cw-active-pill)] text-[var(--cw-text)]'
                          : 'border-[var(--cw-border)] bg-[var(--cw-surface)] text-[var(--cw-text-muted)] hover:border-[var(--cw-border-strong)] hover:text-[var(--cw-text)]'
                      }`}
                    >
                      <span>/{sk.name}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {!isNew && (
            <div className="rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)]">
              <button
                type="button"
                onClick={() => void toggleInjectionPreview()}
                className="flex w-full items-center justify-between px-3.5 py-2.5 text-left font-medium text-[var(--cw-text)] hover:bg-[var(--cw-surface-hover)]"
              >
                <span className="flex items-center gap-1.5">
                  <Eye className="h-3.5 w-3.5 text-[var(--cw-text-muted)]" />
                  查看 CLI 实际启动参数与注入预览
                </span>
                {previewOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 text-[var(--cw-text-muted)]" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 text-[var(--cw-text-muted)]" />
                )}
              </button>
              {previewOpen && (
                <div className="space-y-2.5 border-t border-[var(--cw-border)] px-3.5 py-3 text-[11px]">
                  {previewLoading || !injectionPreview ? (
                    <div className="text-[var(--cw-text-faint)]">正在生成预览…</div>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[var(--cw-text-muted)]">权限参数：</span>
                        {injectionPreview.permissionFlags.map((flag, i) => (
                          <span
                            key={i}
                            className="rounded border border-[var(--cw-border)] bg-[var(--cw-card-soft)] px-1.5 py-0.5 font-mono text-[10.5px] text-[var(--cw-text)]"
                          >
                            {flag}
                          </span>
                        ))}
                      </div>
                      <div className="text-[var(--cw-text-muted)]">
                        <span className="font-medium text-[var(--cw-text)]">工作树隔离：</span>
                        {injectionPreview.worktreePolicy}
                      </div>
                      <div>
                        <div className="mb-1 flex items-center gap-1 text-[var(--cw-text-muted)]">
                          <Terminal className="h-3 w-3" />
                          <span>CLI 启动命令：</span>
                        </div>
                        <pre className="overflow-x-auto rounded-lg border border-[var(--cw-border)] bg-[var(--cw-code-bg)] p-2.5 font-mono text-[10.5px] whitespace-pre-wrap text-[var(--cw-text)]">
                          {injectionPreview.cliCommandPreview}
                        </pre>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-[var(--cw-border)] px-6 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-3.5 py-1.5 text-xs text-[var(--cw-text-muted)] hover:bg-[var(--cw-surface-hover)]"
          >
            取消
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-lg bg-[var(--cw-text)] px-4 py-1.5 text-xs font-medium text-[var(--cw-bg)] hover:opacity-90 disabled:opacity-50"
          >
            {saving ? '保存中…' : '保存配置'}
          </button>
        </div>
      </form>
    </div>
  );
};
