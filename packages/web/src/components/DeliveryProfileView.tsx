import React, { useEffect, useState } from 'react';
import {
  BellRing,
  CheckCircle2,
  GitBranch,
  Play,
  Rocket,
  Save,
  Send,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { DeliveryProfile, RemoteChannelId } from '@coveworker/shared';
import { api } from '../lib/api';
import { useCoveStore } from '../store/useCoveStore';

const STAGE_LABEL: Record<string, { label: string; cls: string }> = {
  db_guard: { label: 'DB 安全扫描', cls: 'bg-[var(--cw-card-soft)] text-[var(--cw-text-muted)]' },
  review_gate: { label: '代码审查中', cls: 'bg-[var(--cw-card-soft)] text-[var(--cw-text-muted)]' },
  pr_create: { label: '创建 PR', cls: 'bg-[var(--cw-card-soft)] text-[var(--cw-text)]' },
  merge: { label: '合入主分支', cls: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400' },
  deploy: { label: '受控发布中', cls: 'bg-[var(--cw-card-soft)] text-[var(--cw-text)]' },
  smoke_verify: { label: '冒烟校验', cls: 'bg-[var(--cw-card-soft)] text-[var(--cw-text-muted)]' },
  done: { label: '门禁通过', cls: 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400' },
  blocked: { label: '待人工确认', cls: 'bg-amber-500/15 text-amber-600 dark:text-amber-400' },
  failed: { label: '执行失败', cls: 'bg-rose-500/15 text-rose-600 dark:text-rose-400' },
};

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
    autoCreatePr: true,
    maxReviewRounds: 2,
    autoMergeLowRisk: true,
    autoCleanupWorktree: true,
    blockDestructiveDb: true,
  });
  const [diag, setDiag] = useState<{
    repoExists: boolean;
    isGitRepo: boolean;
    currentBranch: string | null;
    ghCliAuthed: boolean;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [runningGate, setRunningGate] = useState(false);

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

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.updateDeliveryProfile(activeProjectId, profile);
      await refreshBoard();
      showToast('项目交付配置已保存');
    } finally {
      setSaving(false);
    }
  };

  const handleRunGate = async () => {
    setRunningGate(true);
    try {
      const run = await api.triggerDeliveryRun(activeProjectId, { dryRun: true });
      await refreshBoard();
      showToast(
        run.stage === 'blocked'
          ? '交付门禁已拦截风险项并推送决策卡片'
          : `交付门禁试跑完成：${STAGE_LABEL[run.stage]?.label || run.stage}`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : '门禁执行失败');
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
    showToast(`${id === 'telegram' ? 'Telegram' : '飞书'}通道配置已保存`);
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
    <div className="flex h-full flex-col overflow-hidden">
      <header className="flex shrink-0 items-center justify-between gap-4 border-b border-[var(--cw-border)] px-8 py-4">
        <div className="min-w-0 flex-1">
          <h1 className="text-[15px] font-semibold tracking-tight text-[var(--cw-text)]">
            交付配置与门禁
          </h1>
          <p className="mt-0.5 text-xs leading-relaxed text-[var(--cw-text-muted)]">
            配置 GitHub PR 自动创建、破坏性数据库变更拦截、代码审查轮次与远程通知通道
          </p>
        </div>
        <button
          type="button"
          disabled={runningGate}
          onClick={() => void handleRunGate()}
          className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[var(--cw-text)] px-3.5 py-1.5 text-xs font-medium text-[var(--cw-bg)] transition hover:opacity-90 disabled:opacity-45"
        >
          <Play className={`h-3.5 w-3.5 ${runningGate ? 'animate-spin' : ''}`} />
          <span>{runningGate ? '门禁检查中…' : '试跑交付门禁'}</span>
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-7 py-5">
        <div className="mx-auto max-w-4xl space-y-6 text-xs">
          {/* Repo & gh Diagnostics */}
          {diag && (
            <div className="cw-glass flex flex-wrap items-center gap-4 rounded-2xl p-4">
              <span className="inline-flex items-center gap-1.5">
                <GitBranch className="h-3.5 w-3.5 text-emerald-400" />
                仓库状态：{diag.isGitRepo ? `Git 已就绪 (${diag.currentBranch})` : '尚未检测到 Git'}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2
                  className={`h-3.5 w-3.5 ${diag.ghCliAuthed ? 'text-emerald-400' : 'text-amber-400'}`}
                />
                GitHub CLI：{diag.ghCliAuthed ? 'gh 已登录授权' : '未登录 (运行 gh auth login)'}
              </span>
            </div>
          )}

          {/* Delivery Profile Form */}
          <form onSubmit={handleSave} className="cw-glass space-y-4 rounded-2xl p-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[var(--cw-text-muted)]">GitHub 仓库 (owner/repo)</label>
                <input
                  value={profile.githubRepo || ''}
                  onChange={(e) => setProfile({ ...profile, githubRepo: e.target.value })}
                  placeholder="your-name/coveworker"
                  className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-bg)]/60 px-3 py-2 font-mono outline-none focus:border-blue-500/60"
                />
              </div>
              <div>
                <label className="mb-1 block text-[var(--cw-text-muted)]">代码审查最大阻断轮次</label>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={profile.maxReviewRounds}
                  onChange={(e) =>
                    setProfile({ ...profile, maxReviewRounds: Number(e.target.value) || 2 })
                  }
                  className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-bg)]/60 px-3 py-2 outline-none focus:border-blue-500/60"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {[
                { key: 'autoCreatePr', label: '任务完成后自动推分支并创建 PR' },
                { key: 'autoMergeLowRisk', label: '低风险改动自动测试+审查通过后合入 main' },
                { key: 'autoCleanupWorktree', label: 'PR 合并或取消后自动归档 Diff 并销毁 Worktree' },
                { key: 'blockDestructiveDb', label: '拦截破坏性 DB 变更（DROP/删列）强制发卡片拍板' },
              ].map((item) => {
                const k = item.key as keyof DeliveryProfile;
                return (
                  <label
                    key={item.key}
                    className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-[var(--cw-border)] bg-[var(--cw-bg)]/35 p-3"
                  >
                    <input
                      type="checkbox"
                      checked={Boolean(profile[k])}
                      onChange={(e) => setProfile({ ...profile, [k]: e.target.checked })}
                      className="h-4 w-4 accent-zinc-900 dark:accent-zinc-100"
                    />
                    <span>{item.label}</span>
                  </label>
                );
              })}
            </div>

            <div className="space-y-3 border-t border-[var(--cw-border)] pt-4">
              <div className="flex items-center gap-1.5 font-medium text-emerald-400">
                <ShieldCheck className="h-3.5 w-3.5" />
                上线发布与界面预览配置
              </div>
              <div>
                <label className="mb-1 block text-[var(--cw-text-muted)]">合并 main 后受控发布命令（模板）</label>
                <input
                  value={profile.deployCommand || ''}
                  onChange={(e) => setProfile({ ...profile, deployCommand: e.target.value })}
                  placeholder="例如：npm run build && pm2 reload app"
                  className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-bg)]/60 px-3 py-2 font-mono outline-none focus:border-blue-500/60"
                />
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[var(--cw-text-muted)]">业务前端默认预览 URL</label>
                  <input
                    value={profile.previewUrl || ''}
                    onChange={(e) => setProfile({ ...profile, previewUrl: e.target.value })}
                    placeholder="http://localhost:5173"
                    className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-bg)]/60 px-3 py-2 font-mono outline-none focus:border-blue-500/60"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[var(--cw-text-muted)]">上线后冒烟健康检查 URL</label>
                  <input
                    value={profile.healthcheckUrl || ''}
                    onChange={(e) => setProfile({ ...profile, healthcheckUrl: e.target.value })}
                    placeholder="http://localhost:3000/health"
                    className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-bg)]/60 px-3 py-2 font-mono outline-none focus:border-blue-500/60"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--cw-text)] px-4 py-2 font-medium text-[var(--cw-bg)] transition hover:opacity-90 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? '保存中…' : '保存交付配置'}</span>
              </button>
            </div>
          </form>

          {/* Remote Bidirectional Approval Channels */}
          <div className="cw-glass space-y-4 rounded-2xl p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <BellRing className="h-4 w-4 text-amber-400" />
                远程双向拍板通道（无需公网 IP）
              </div>
              <span className="text-[11px] text-[var(--cw-text-muted)]">
                触发「先问清单 / DB 拦截 / 前端定版」时自动推卡片到手机拍板
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {/* Telegram */}
              <div className="space-y-3 rounded-xl border border-[var(--cw-border)] bg-[var(--cw-bg)]/40 p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 font-semibold">
                    <span>Telegram Bot 长连接</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] ${
                        tgChannel?.status === 'connected'
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : tgChannel?.status === 'error'
                            ? 'bg-rose-500/15 text-rose-400'
                            : 'bg-slate-500/20 text-slate-400'
                      }`}
                    >
                      {tgChannel?.statusMessage || '未启用'}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={tgEnabled}
                    onClick={() => setTgEnabled((v) => !v)}
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                      tgEnabled ? 'bg-zinc-900 dark:bg-zinc-200' : 'bg-zinc-400/40'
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
                  className="w-full rounded-lg border border-[var(--cw-border)] bg-[var(--cw-surface)] px-2.5 py-1.5 font-mono text-[11px] outline-none"
                />
                <input
                  value={tgChatId}
                  onChange={(e) => setTgChatId(e.target.value)}
                  placeholder="你的 Chat ID（支持直接回复消息或 /idea 记灵感）"
                  className="w-full rounded-lg border border-[var(--cw-border)] bg-[var(--cw-surface)] px-2.5 py-1.5 font-mono text-[11px] outline-none"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => void saveChannel('telegram')}
                    className="rounded-lg border border-[var(--cw-border)] px-3 py-1 hover:bg-[var(--cw-surface-hover)]"
                  >
                    保存
                  </button>
                  <button
                    type="button"
                    disabled={testingChannel === 'telegram'}
                    onClick={() => void testChannel('telegram')}
                    className="inline-flex items-center gap-1 rounded-lg bg-[var(--cw-text)] px-3 py-1 font-medium text-[var(--cw-bg)] hover:opacity-90"
                  >
                    <Send className="h-3 w-3" />
                    发送测试卡片
                  </button>
                </div>
              </div>

              {/* Feishu */}
              <div className="space-y-3 rounded-xl border border-[var(--cw-border)] bg-[var(--cw-bg)]/40 p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 font-semibold">
                    <span>飞书自定义机器人卡片</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] ${
                        fsChannel?.status === 'connected'
                          ? 'bg-emerald-500/15 text-emerald-400'
                          : fsChannel?.status === 'error'
                            ? 'bg-rose-500/15 text-rose-400'
                            : 'bg-slate-500/20 text-slate-400'
                      }`}
                    >
                      {fsChannel?.statusMessage || '未启用'}
                    </span>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={fsEnabled}
                    onClick={() => setFsEnabled((v) => !v)}
                    className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                      fsEnabled ? 'bg-zinc-900 dark:bg-zinc-200' : 'bg-zinc-400/40'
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
                  placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..."
                  className="w-full rounded-lg border border-[var(--cw-border)] bg-[var(--cw-surface)] px-2.5 py-1.5 font-mono text-[11px] outline-none"
                />
                <div className="rounded-lg bg-[var(--cw-surface)]/60 p-2 text-[10.5px] text-[var(--cw-text-faint)]">
                  卡片交互回调端点：<code className="font-mono">POST /api/channels/feishu/callback</code>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => void saveChannel('feishu')}
                    className="rounded-lg border border-[var(--cw-border)] px-3 py-1 hover:bg-[var(--cw-surface-hover)]"
                  >
                    保存
                  </button>
                  <button
                    type="button"
                    disabled={testingChannel === 'feishu'}
                    onClick={() => void testChannel('feishu')}
                    className="inline-flex items-center gap-1 rounded-lg bg-[var(--cw-text)] px-3 py-1 font-medium text-[var(--cw-bg)] hover:opacity-90"
                  >
                    <Send className="h-3 w-3" />
                    发送测试卡片
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* Recent Delivery Runs History */}
          <div className="cw-glass space-y-3 rounded-2xl p-5">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <ShieldAlert className="h-4 w-4 text-blue-400" />
              近期交付门禁记录
            </div>
            {deliveryRuns.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--cw-border)] py-6 text-center text-[var(--cw-text-faint)]">
                暂无门禁记录，点击右上角「试跑交付门禁」可立即对当前工作区执行 DB 扫描与审查把关
              </div>
            ) : (
              <div className="space-y-2.5">
                {deliveryRuns.map((run) => {
                  const meta = STAGE_LABEL[run.stage] || {
                    label: run.stage,
                    cls: 'bg-slate-500/20 text-slate-400',
                  };
                  return (
                    <div
                      key={run.id}
                      className="rounded-xl border border-[var(--cw-border)] bg-[var(--cw-bg)]/45 p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${meta.cls}`}>
                            {meta.label}
                          </span>
                          <span className="font-mono text-[11px] text-[var(--cw-text-muted)]">
                            审查轮次 {run.reviewRound}/{run.maxReviewRounds}
                          </span>
                        </div>
                        <span className="text-[10.5px] text-[var(--cw-text-faint)]">
                          {new Date(run.createdAt).toLocaleString()}
                        </span>
                      </div>
                      {run.findings.length > 0 && (
                        <div className="mt-2 space-y-1 text-rose-300">
                          {run.findings.map((f, i) => (
                            <div key={i} className="font-mono text-[11px]">
                              · {f.rule}: {f.snippet}
                            </div>
                          ))}
                        </div>
                      )}
                      {run.smokeStatus && (
                        <p className="mt-1.5 text-[11px] text-[var(--cw-text-muted)]">
                          {run.smokeStatus}
                        </p>
                      )}
                      {run.reviewSummary && (
                        <p className="mt-1.5 line-clamp-2 text-[11px] text-[var(--cw-text-muted)]">
                          {run.reviewSummary}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
