import React, { useEffect, useState } from 'react';
import {
  BellRing,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  GitBranch,
  GitPullRequest,
  Laptop,
  Play,
  Send,
  SlidersHorizontal,
  Zap,
} from 'lucide-react';
import type { DeliveryProfile, RemoteChannelId } from '@coveworker/shared';
import { api } from '../lib/api';
import { useCoveStore } from '../store/useCoveStore';

const STAGE_LABEL: Record<string, { label: string; cls: string }> = {
  db_guard: { label: '安全扫描', cls: 'bg-[var(--cw-card-soft)] text-[var(--cw-text-muted)]' },
  review_gate: { label: '自动审查中', cls: 'bg-[var(--cw-card-soft)] text-[var(--cw-text-muted)]' },
  pr_create: { label: '创建 PR', cls: 'bg-[var(--cw-card-soft)] text-[var(--cw-text)]' },
  merge: { label: '合入主分支', cls: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400' },
  deploy: { label: '自动发布中', cls: 'bg-[var(--cw-card-soft)] text-[var(--cw-text)]' },
  smoke_verify: { label: '健康校验', cls: 'bg-[var(--cw-card-soft)] text-[var(--cw-text-muted)]' },
  done: { label: '检查通过', cls: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400' },
  blocked: { label: '待你确认', cls: 'bg-amber-500/15 text-amber-600 dark:text-amber-400' },
  failed: { label: '未通过', cls: 'bg-rose-500/15 text-rose-600 dark:text-rose-400' },
};

type DeliveryModeKey = 'local_manual' | 'auto_pr' | 'full_auto';

function resolveDeliveryMode(profile: DeliveryProfile): DeliveryModeKey {
  if (!profile.autoCreatePr) return 'local_manual';
  if (!profile.autoMergeLowRisk) return 'auto_pr';
  return 'full_auto';
}

const DELIVERY_MODES: Array<{
  id: DeliveryModeKey;
  title: string;
  tag: string;
  summary: string;
  highlights: string[];
  icon: React.ReactNode;
  patch: Partial<DeliveryProfile>;
}> = [
  {
    id: 'local_manual',
    title: '本地确认合并',
    tag: '最简单 · 日常推荐',
    summary: '每次改完代码先在对话里看效果，满意后点一下「合并」即落入本地主分支，不自动往远端推送',
    highlights: ['独立分支隔离改动', '点一下合并即完成迭代'],
    icon: <Laptop className="h-4 w-4" />,
    patch: {
      autoCreatePr: false,
      autoMergeLowRisk: false,
      autoCleanupWorktree: true,
      blockDestructiveDb: true,
      maxReviewRounds: 1,
    },
  },
  {
    id: 'auto_pr',
    title: '自动提 GitHub PR',
    tag: '团队协作',
    summary: '任务完成并通过自检后，自动推送新分支并创建 GitHub Pull Request，由你在网页确认合并',
    highlights: ['自动识别 GitHub 仓库', '自动审查与删库拦截'],
    icon: <GitPullRequest className="h-4 w-4" />,
    patch: {
      autoCreatePr: true,
      autoMergeLowRisk: false,
      autoCleanupWorktree: true,
      blockDestructiveDb: true,
      maxReviewRounds: 2,
    },
  },
  {
    id: 'full_auto',
    title: '全自动闭环迭代',
    tag: '无人值守',
    summary: '常规低风险改动经审查通过后自动合入主分支并清理临时分支；仅遇到删表等高危变更停下问你',
    highlights: ['小改动自动合入主分支', '高危变更强制停下请示'],
    icon: <Zap className="h-4 w-4" />,
    patch: {
      autoCreatePr: true,
      autoMergeLowRisk: true,
      autoCleanupWorktree: true,
      blockDestructiveDb: true,
      maxReviewRounds: 2,
    },
  },
];

export const DeliveryProfileView: React.FC = () => {
  const {
    activeProjectId,
    deliveryRuns,
    channels,
    refreshBoard,
    bootstrap,
    showToast,
  } = useCoveStore();

  const [profile, setProfile] = useState<DeliveryProfile>({
    autoCreatePr: false,
    maxReviewRounds: 2,
    autoMergeLowRisk: false,
    autoCleanupWorktree: true,
    blockDestructiveDb: true,
  });
  const [diag, setDiag] = useState<{
    repoExists: boolean;
    isGitRepo: boolean;
    currentBranch: string | null;
    ghCliAuthed: boolean;
    detectedGithubRepo?: string | null;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [runningGate, setRunningGate] = useState(false);
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const tgChannel = channels.find((c) => c.id === 'telegram');
  const fsChannel = channels.find((c) => c.id === 'feishu');

  const [tgEnabled, setTgEnabled] = useState(false);
  const [tgToken, setTgToken] = useState('');
  const [tgChatId, setTgChatId] = useState('');
  const [fsEnabled, setFsEnabled] = useState(false);
  const [fsWebhook, setFsWebhook] = useState('');
  const [testingChannel, setTestingChannel] = useState<RemoteChannelId | null>(null);

  useEffect(() => {
    if (!activeProjectId) return;
    void api.getDeliveryProfile(activeProjectId).then((res) => {
      setProfile(res.profile);
      setDiag(res.diagnostics);
    });
  }, [activeProjectId]);

  useEffect(() => {
    if (tgChannel) {
      setTgEnabled(tgChannel.enabled);
      setTgToken(tgChannel.config.botToken || '');
      setTgChatId(tgChannel.config.chatId || '');
    }
    if (fsChannel) {
      setFsEnabled(fsChannel.enabled);
      setFsWebhook(fsChannel.config.webhookUrl || '');
    }
  }, [tgChannel, fsChannel]);

  const currentMode = resolveDeliveryMode(profile);
  const activeRepoName = profile.githubRepo?.trim() || diag?.detectedGithubRepo || null;
  const anyChannelEnabled = Boolean(tgEnabled || fsEnabled);

  const handleSelectMode = async (mode: (typeof DELIVERY_MODES)[number]) => {
    const nextProfile: DeliveryProfile = {
      ...profile,
      ...mode.patch,
    };
    setProfile(nextProfile);
    setSaving(true);
    try {
      await api.updateDeliveryProfile(activeProjectId, nextProfile);
      await refreshBoard();
      showToast(`已切换为「${mode.title}」模式并自动保存`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存交付模式失败');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAdvanced = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.updateDeliveryProfile(activeProjectId, profile);
      await refreshBoard();
      showToast('高级发布参数已保存');
    } finally {
      setSaving(false);
    }
  };

  const handleRunGate = async () => {
    setRunningGate(true);
    try {
      const run = await api.triggerDeliveryRun(activeProjectId, { dryRun: true });
      await refreshBoard();
      setAdvancedOpen(true);
      showToast(
        run.stage === 'blocked'
          ? '发现需确认项，已生成拍板提醒'
          : `安全自检通过：${STAGE_LABEL[run.stage]?.label || run.stage}`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '执行自检失败');
    } finally {
      setRunningGate(false);
    }
  };

  const saveChannel = async (id: RemoteChannelId) => {
    if (id === 'telegram') {
      await api.updateChannel('telegram', {
        enabled: tgEnabled,
        config: { botToken: tgToken.trim(), chatId: tgChatId.trim() },
      });
    } else {
      await api.updateChannel('feishu', {
        enabled: fsEnabled,
        config: { webhookUrl: fsWebhook.trim() },
      });
    }
    await bootstrap();
    showToast(`${id === 'telegram' ? 'Telegram' : '飞书'}通知已保存`);
  };

  const testChannel = async (id: RemoteChannelId) => {
    setTestingChannel(id);
    try {
      await saveChannel(id);
      const res = await api.testChannel(id);
      showToast(res.message);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '测试发送失败');
    } finally {
      setTestingChannel(null);
    }
  };

  return (
    <div className="flex h-full min-w-0 flex-col overflow-hidden">
      <header className="flex shrink-0 items-center justify-between gap-4 border-b border-[var(--cw-border)] px-8 py-4">
        <div className="min-w-0 flex-1">
          <h1 className="text-[15px] font-semibold tracking-tight text-[var(--cw-text)]">
            交付迭代方式
          </h1>
          <p className="mt-0.5 text-xs leading-relaxed text-[var(--cw-text-muted)]">
            选一种最顺手的代码交付节奏，点选即自动保存生效，无需手动填仓库参数
          </p>
        </div>

        <button
          type="button"
          disabled={runningGate}
          onClick={() => void handleRunGate()}
          className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--cw-border-strong)] bg-[var(--cw-surface)] px-3 py-1.5 text-xs font-medium text-[var(--cw-text)] transition hover:bg-[var(--cw-surface-hover)] disabled:opacity-45"
        >
          <Play className={`h-3.5 w-3.5 text-[var(--cw-text-muted)] ${runningGate ? 'animate-spin' : ''}`} />
          <span>{runningGate ? '安全自检中…' : '试跑一次安全自检'}</span>
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-8 py-6">
        <div className="mx-auto max-w-4xl space-y-6 text-xs">
          {/* Auto-Detected Repo & GitHub Status Strip */}
          {diag && (
            <div className="cw-glass flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-3">
              <div className="flex flex-wrap items-center gap-4 text-[12px]">
                <span className="inline-flex items-center gap-1.5 text-[var(--cw-text)]">
                  <GitBranch className="h-3.5 w-3.5 text-emerald-500" />
                  <span>
                    {diag.isGitRepo
                      ? `本地分支：${diag.currentBranch || 'main'}`
                      : '当前目录尚未初始化 Git'}
                  </span>
                </span>

                {activeRepoName && (
                  <span className="inline-flex items-center gap-1.5 text-[var(--cw-text-muted)]">
                    <span>·</span>
                    <span>已自动识别 GitHub：</span>
                    <code className="rounded bg-[var(--cw-card-soft)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--cw-text)]">
                      {activeRepoName}
                    </code>
                  </span>
                )}

                <span className="inline-flex items-center gap-1.5 text-[var(--cw-text-muted)]">
                  <CheckCircle2
                    className={`h-3.5 w-3.5 ${
                      diag.ghCliAuthed ? 'text-emerald-500' : 'text-[var(--cw-text-faint)]'
                    }`}
                  />
                  <span>
                    {diag.ghCliAuthed
                      ? 'GitHub 已授权（支持自动提 PR）'
                      : 'GitHub 未登录（本地确认合并可直接使用）'}
                  </span>
                </span>
              </div>

              {saving && (
                <span className="text-[11px] text-[var(--cw-text-faint)]">正在保存…</span>
              )}
            </div>
          )}

          {/* 3 Idiot-Proof 1-Click Delivery Mode Cards */}
          <section className="space-y-2.5">
            <div className="px-1">
              <h2 className="text-[13px] font-semibold text-[var(--cw-text)]">
                任务改完后怎么交付
              </h2>
            </div>

            <div className="grid grid-cols-1 gap-3.5 md:grid-cols-3">
              {DELIVERY_MODES.map((mode) => {
                const active = currentMode === mode.id;
                const needsGhHint =
                  (mode.id === 'auto_pr' || mode.id === 'full_auto') &&
                  diag &&
                  !diag.ghCliAuthed;

                return (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => void handleSelectMode(mode)}
                    className={`group flex h-full flex-col justify-between rounded-2xl border p-4 text-left transition ${
                      active
                        ? 'border-[var(--cw-text)] bg-[var(--cw-surface)] shadow-sm'
                        : 'cw-glass border-[var(--cw-border)] hover:border-[var(--cw-border-strong)]'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--cw-border)] bg-[var(--cw-card-soft)] text-[var(--cw-text)]">
                          {mode.icon}
                        </div>

                        {active ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--cw-text)] px-2.5 py-0.5 text-[10.5px] font-medium text-[var(--cw-bg)]">
                            <Check className="h-3 w-3" />
                            <span>当前使用</span>
                          </span>
                        ) : (
                          <span className="rounded-md bg-[var(--cw-card-soft)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--cw-text-muted)]">
                            {mode.tag}
                          </span>
                        )}
                      </div>

                      <div className="mt-3.5 text-[14px] font-semibold tracking-tight text-[var(--cw-text)]">
                        {mode.title}
                      </div>

                      <p className="mt-1.5 text-[12px] leading-relaxed text-[var(--cw-text-muted)]">
                        {mode.summary}
                      </p>
                    </div>

                    <div className="mt-4 space-y-1.5 border-t border-[var(--cw-border)] pt-3">
                      <div className="flex flex-wrap gap-1.5">
                        {mode.highlights.map((h) => (
                          <span
                            key={h}
                            className="rounded-md bg-[var(--cw-card-soft)] px-2 py-0.5 text-[10.5px] text-[var(--cw-text-muted)]"
                          >
                            {h}
                          </span>
                        ))}
                      </div>

                      {active && needsGhHint && (
                        <p className="pt-1 text-[11px] text-amber-600 dark:text-amber-400">
                          首次自动提 PR 前，在终端运行一次 <code className="font-mono">gh auth login</code> 登录 GitHub 即可
                        </p>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Optional Folded Section 1: Mobile Notifications (Telegram / Feishu) */}
          <div className="cw-glass overflow-hidden rounded-2xl">
            <button
              type="button"
              onClick={() => setNotifyOpen((v) => !v)}
              className="flex w-full items-center justify-between px-5 py-3.5 text-left transition hover:bg-[var(--cw-surface-hover)]/45"
            >
              <div className="flex items-center gap-2.5">
                <BellRing className="h-4 w-4 text-[var(--cw-text-muted)]" />
                <div>
                  <span className="text-[13px] font-semibold text-[var(--cw-text)]">
                    手机通知提醒（可选）
                  </span>
                  <span className="ml-2 text-xs text-[var(--cw-text-faint)]">
                    遇到需要你拍板的问题时，自动推送到飞书或 Telegram
                  </span>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2 text-[11px] text-[var(--cw-text-muted)]">
                <span>{anyChannelEnabled ? '已开启' : '默认关闭'}</span>
                {notifyOpen ? (
                  <ChevronDown className="h-4 w-4" />
                ) : (
                  <ChevronRight className="h-4 w-4" />
                )}
              </div>
            </button>

            {notifyOpen && (
              <div className="grid grid-cols-1 gap-4 border-t border-[var(--cw-border)] p-5 md:grid-cols-2">
                {/* Telegram */}
                <div className="space-y-3 rounded-xl border border-[var(--cw-border)] bg-[var(--cw-card-soft)]/50 p-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 font-semibold text-[var(--cw-text)]">
                      <span>Telegram 机器人</span>
                      <span className="rounded-md bg-[var(--cw-surface)] px-2 py-0.5 text-[10px] font-normal text-[var(--cw-text-muted)]">
                        {tgChannel?.statusMessage || (tgEnabled ? '已开启' : '未开启')}
                      </span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={tgEnabled}
                      onClick={() => setTgEnabled((v) => !v)}
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                        tgEnabled ? 'bg-[var(--cw-text)]' : 'bg-zinc-400/40'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-[var(--cw-bg)] shadow transition-transform ${
                          tgEnabled ? 'translate-x-4.5' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                  <input
                    value={tgToken}
                    onChange={(e) => setTgToken(e.target.value)}
                    placeholder="Bot Token (来自 @BotFather)"
                    className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 font-mono text-[11px] outline-none focus:border-[var(--cw-border-strong)]"
                  />
                  <input
                    value={tgChatId}
                    onChange={(e) => setTgChatId(e.target.value)}
                    placeholder="你的 Chat ID"
                    className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 font-mono text-[11px] outline-none focus:border-[var(--cw-border-strong)]"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => void saveChannel('telegram')}
                      className="rounded-lg border border-[var(--cw-border-strong)] bg-[var(--cw-surface)] px-3 py-1.5 hover:bg-[var(--cw-surface-hover)]"
                    >
                      保存
                    </button>
                    <button
                      type="button"
                      disabled={testingChannel === 'telegram'}
                      onClick={() => void testChannel('telegram')}
                      className="inline-flex items-center gap-1 rounded-lg bg-[var(--cw-text)] px-3 py-1.5 font-medium text-[var(--cw-bg)] hover:opacity-90"
                    >
                      <Send className="h-3 w-3" />
                      <span>测试发送</span>
                    </button>
                  </div>
                </div>

                {/* Feishu */}
                <div className="space-y-3 rounded-xl border border-[var(--cw-border)] bg-[var(--cw-card-soft)]/50 p-4">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 font-semibold text-[var(--cw-text)]">
                      <span>飞书群机器人</span>
                      <span className="rounded-md bg-[var(--cw-surface)] px-2 py-0.5 text-[10px] font-normal text-[var(--cw-text-muted)]">
                        {fsChannel?.statusMessage || (fsEnabled ? '已开启' : '未开启')}
                      </span>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={fsEnabled}
                      onClick={() => setFsEnabled((v) => !v)}
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                        fsEnabled ? 'bg-[var(--cw-text)]' : 'bg-zinc-400/40'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-[var(--cw-bg)] shadow transition-transform ${
                          fsEnabled ? 'translate-x-4.5' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                  <input
                    value={fsWebhook}
                    onChange={(e) => setFsWebhook(e.target.value)}
                    placeholder="飞书自定义机器人 Webhook 地址"
                    className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 font-mono text-[11px] outline-none focus:border-[var(--cw-border-strong)]"
                  />
                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void saveChannel('feishu')}
                      className="rounded-lg border border-[var(--cw-border-strong)] bg-[var(--cw-surface)] px-3 py-1.5 hover:bg-[var(--cw-surface-hover)]"
                    >
                      保存
                    </button>
                    <button
                      type="button"
                      disabled={testingChannel === 'feishu'}
                      onClick={() => void testChannel('feishu')}
                      className="inline-flex items-center gap-1 rounded-lg bg-[var(--cw-text)] px-3 py-1.5 font-medium text-[var(--cw-bg)] hover:opacity-90"
                    >
                      <Send className="h-3 w-3" />
                      <span>测试发送</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Optional Folded Section 2: Advanced Deploy Hook & Check History */}
          <div className="cw-glass overflow-hidden rounded-2xl">
            <button
              type="button"
              onClick={() => setAdvancedOpen((v) => !v)}
              className="flex w-full items-center justify-between px-5 py-3.5 text-left transition hover:bg-[var(--cw-surface-hover)]/45"
            >
              <div className="flex items-center gap-2.5">
                <SlidersHorizontal className="h-4 w-4 text-[var(--cw-text-muted)]" />
                <div>
                  <span className="text-[13px] font-semibold text-[var(--cw-text)]">
                    高级选项与自检记录（可选）
                  </span>
                  <span className="ml-2 text-xs text-[var(--cw-text-faint)]">
                    合并后自动部署脚本、本地预览地址与历史检查日志，一般保持留空即可
                  </span>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2 text-[11px] text-[var(--cw-text-muted)]">
                {deliveryRuns.length > 0 && <span>{deliveryRuns.length} 条记录</span>}
                {advancedOpen ? (
                  <ChevronDown className="h-4 w-4" />
                ) : (
                  <ChevronRight className="h-4 w-4" />
                )}
              </div>
            </button>

            {advancedOpen && (
              <div className="space-y-5 border-t border-[var(--cw-border)] p-5">
                <form onSubmit={handleSaveAdvanced} className="space-y-3.5">
                  <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[var(--cw-text-muted)]">
                        合并后自动执行命令（留空则不自动部署）
                      </label>
                      <input
                        value={profile.deployCommand || ''}
                        onChange={(e) => setProfile({ ...profile, deployCommand: e.target.value })}
                        placeholder="例如：npm run build"
                        className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 font-mono outline-none focus:border-[var(--cw-border-strong)]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[var(--cw-text-muted)]">
                        自定义 GitHub 仓库（留空自动读取 git remote）
                      </label>
                      <input
                        value={profile.githubRepo || ''}
                        onChange={(e) => setProfile({ ...profile, githubRepo: e.target.value })}
                        placeholder={diag?.detectedGithubRepo || 'owner/repo（自动识别）'}
                        className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 font-mono outline-none focus:border-[var(--cw-border-strong)]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[var(--cw-text-muted)]">
                        前端预览地址（选填）
                      </label>
                      <input
                        value={profile.previewUrl || ''}
                        onChange={(e) => setProfile({ ...profile, previewUrl: e.target.value })}
                        placeholder="http://localhost:5173"
                        className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 font-mono outline-none focus:border-[var(--cw-border-strong)]"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[var(--cw-text-muted)]">
                        上线后健康检查地址（选填）
                      </label>
                      <input
                        value={profile.healthcheckUrl || ''}
                        onChange={(e) => setProfile({ ...profile, healthcheckUrl: e.target.value })}
                        placeholder="http://localhost:3000/health"
                        className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3 py-2 font-mono outline-none focus:border-[var(--cw-border-strong)]"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={saving}
                      className="rounded-xl bg-[var(--cw-text)] px-4 py-1.5 font-medium text-[var(--cw-bg)] transition hover:opacity-90 disabled:opacity-45"
                    >
                      保存高级参数
                    </button>
                  </div>
                </form>

                {deliveryRuns.length > 0 && (
                  <div className="space-y-2 border-t border-[var(--cw-border)] pt-4">
                    <div className="font-semibold text-[var(--cw-text)]">近期自检记录</div>
                    {deliveryRuns.slice(0, 6).map((run) => {
                      const meta = STAGE_LABEL[run.stage] || {
                        label: run.stage,
                        cls: 'bg-[var(--cw-card-soft)] text-[var(--cw-text-muted)]',
                      };
                      return (
                        <div
                          key={run.id}
                          className="rounded-xl border border-[var(--cw-border)] bg-[var(--cw-card-soft)]/50 p-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className={`rounded-md px-2 py-0.5 text-[10.5px] font-medium ${meta.cls}`}>
                              {meta.label}
                            </span>
                            <span className="text-[10.5px] text-[var(--cw-text-faint)]">
                              {new Date(run.createdAt).toLocaleString()}
                            </span>
                          </div>
                          {run.smokeStatus && (
                            <p className="mt-1.5 text-[11px] text-[var(--cw-text-muted)]">
                              {run.smokeStatus}
                            </p>
                          )}
                          {run.reviewSummary && (
                            <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--cw-text-muted)]">
                              {run.reviewSummary}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
