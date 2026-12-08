import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BellRing,
  CheckCircle2,
  ExternalLink,
  FolderGit2,
  GitBranch,
  Play,
  RefreshCw,
  Rocket,
  Save,
  Send,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import type { DeliveryDiagnostics, DeliveryProfile, RemoteChannelId } from '@coveworker/shared';
import { api } from '../lib/api';
import { useCoveStore } from '../store/useCoveStore';

const STAGE_LABEL: Record<string, { label: string; cls: string }> = {
  db_guard: { label: 'DB 安全扫描', cls: 'bg-blue-500/15 text-blue-400' },
  review_gate: { label: '红队审查中', cls: 'bg-indigo-500/15 text-indigo-400' },
  pr_create: { label: '创建 PR', cls: 'bg-cyan-500/15 text-cyan-400' },
  merge: { label: '合入主干', cls: 'bg-teal-500/15 text-teal-400' },
  deploy: { label: '受控发布中', cls: 'bg-violet-500/15 text-violet-400' },
  smoke_verify: { label: '冒烟核实', cls: 'bg-blue-500/15 text-blue-400' },
  done: { label: '门禁通过', cls: 'bg-emerald-500/15 text-emerald-400' },
  blocked: { label: '已拦截待拍板', cls: 'bg-amber-500/20 text-amber-400' },
  failed: { label: '执行失败', cls: 'bg-rose-500/20 text-rose-400' },
};

export const DeliveryProfileView: React.FC = () => {
  const {
    activeProjectId,
    projects,
    goals,
    deliveryRuns,
    channels,
    refreshBoard,
    bootstrap,
    showToast,
  } = useCoveStore();

  const activeProject = projects.find((p) => p.id === activeProjectId);

  const [profile, setProfile] = useState<DeliveryProfile>({
    autoCreatePr: true,
    maxReviewRounds: 2,
    autoMergeLowRisk: true,
    autoCleanupWorktree: true,
    blockDestructiveDb: true,
  });
  const [diag, setDiag] = useState<DeliveryDiagnostics | null>(null);
  const [loadingDiag, setLoadingDiag] = useState(false);
  const [diagError, setDiagError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [runningMode, setRunningMode] = useState<'dry' | 'live' | null>(null);
  const loadSeqRef = useRef(0);

  const tgChannel = channels.find((c) => c.id === 'telegram');
  const fsChannel = channels.find((c) => c.id === 'feishu');

  const [tgEnabled, setTgEnabled] = useState(false);
  const [tgToken, setTgToken] = useState('');
  const [tgChatId, setTgChatId] = useState('');
  const [fsEnabled, setFsEnabled] = useState(false);
  const [fsWebhook, setFsWebhook] = useState('');
  const [testingChannel, setTestingChannel] = useState<RemoteChannelId | null>(null);

  const loadDeliveryProfile = useCallback(async () => {
    if (!activeProjectId) return;
    const seq = ++loadSeqRef.current;
    setLoadingDiag(true);
    setDiagError(null);
    try {
      const res = await api.getDeliveryProfile(activeProjectId);
      if (seq !== loadSeqRef.current) return;
      setProfile(res.profile);
      setDiag(res.diagnostics);
    } catch (err) {
      if (seq !== loadSeqRef.current) return;
      setDiagError(err instanceof Error ? err.message : '读取交付诊断信息失败');
    } finally {
      if (seq === loadSeqRef.current) {
        setLoadingDiag(false);
      }
    }
  }, [activeProjectId]);

  useEffect(() => {
    void loadDeliveryProfile();
  }, [loadDeliveryProfile, activeProject?.repoPath]);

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
    if (!activeProjectId) return;
    setSaving(true);
    try {
      const updated = await api.updateDeliveryProfile(activeProjectId, profile);
      setProfile(updated.deliveryProfile);
      await refreshBoard();
      await loadDeliveryProfile();
      showToast('项目交付配置已保存');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '保存交付配置失败');
    } finally {
      setSaving(false);
    }
  };

  const handleRunGate = async (dryRun: boolean) => {
    if (!activeProjectId) return;
    if (!dryRun) {
      const actions = [
        profile.autoCreatePr ? '推送分支并创建 PR' : null,
        profile.autoCreatePr && profile.autoMergeLowRisk ? '自动合并' : null,
        profile.deployCommand?.trim() ? '执行受控发布命令' : null,
        profile.healthcheckUrl?.trim() ? '冒烟健康检查' : null,
      ].filter(Boolean);
      const summary = actions.length > 0 ? actions.join(' → ') : '仅门禁审查';
      const confirmed = window.confirm(
        `确认执行正式交付？\n\n本次将在 DB 拦截与红队审查通过后依次执行：${summary}。`
      );
      if (!confirmed) return;
    }

    setRunningMode(dryRun ? 'dry' : 'live');
    try {
      const run = await api.triggerDeliveryRun(activeProjectId, { dryRun });
      await refreshBoard();
      if (run.stage === 'blocked') {
        showToast('交付门禁已拦截风险项并推送决策卡片');
      } else if (run.stage === 'failed') {
        showToast(run.smokeStatus || '交付门禁执行失败');
      } else {
        showToast(
          dryRun
            ? `门禁预检完成：${STAGE_LABEL[run.stage]?.label || run.stage}`
            : `正式交付完成：${STAGE_LABEL[run.stage]?.label || run.stage}`
        );
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '门禁执行失败');
    } finally {
      setRunningMode(null);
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
      <header className="flex shrink-0 items-center justify-between border-b border-[var(--cw-border)] px-7 py-4">
        <div>
          <h1 className="flex items-center gap-2 text-base font-semibold tracking-tight">
            <Rocket className="h-4 w-4 text-blue-400" />
            GitHub 交付门禁、DB 拦截与远程拍板通道
          </h1>
          <p className="text-xs text-[var(--cw-text-muted)]">
            由 Daemon 确定性托管仓库分支、破坏性 DB 变更拦截、≤2 轮红队审查、Worktree 自动销毁与 Telegram/飞书远程拍板
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={runningMode !== null}
            onClick={() => void handleRunGate(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3.5 py-2 text-xs font-medium text-[var(--cw-text)] transition hover:bg-[var(--cw-surface-hover)] disabled:opacity-50"
          >
            <Play className={`h-3.5 w-3.5 ${runningMode === 'dry' ? 'animate-spin' : ''}`} />
            {runningMode === 'dry' ? '预检中...' : '试跑门禁预检'}
          </button>
          <button
            type="button"
            disabled={runningMode !== null}
            onClick={() => void handleRunGate(false)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 px-3.5 py-2 text-xs font-medium text-white shadow-sm transition hover:opacity-95 disabled:opacity-50"
          >
            <Rocket className={`h-3.5 w-3.5 ${runningMode === 'live' ? 'animate-pulse' : ''}`} />
            {runningMode === 'live' ? '正式交付中...' : '执行正式交付'}
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-7 py-5">
        <div className="mx-auto max-w-4xl space-y-6 text-xs">
          {/* Repo & gh Diagnostics */}
          <div className="cw-glass space-y-3 rounded-2xl p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <FolderGit2 className="h-3.5 w-3.5 shrink-0 text-blue-400" />
                <span className="shrink-0 font-medium">
                  {diag?.projectName || activeProject?.name || '当前项目'}
                </span>
                <span
                  title={diag?.repoPath || activeProject?.repoPath || ''}
                  className="truncate font-mono text-[11px] text-[var(--cw-text-muted)]"
                >
                  {diag?.repoPath || activeProject?.repoPath || '未设置路径'}
                </span>
              </div>
              <button
                type="button"
                disabled={loadingDiag}
                onClick={() => void loadDeliveryProfile()}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--cw-border)] px-2.5 py-1 text-[11px] text-[var(--cw-text-muted)] transition hover:bg-[var(--cw-surface-hover)] hover:text-[var(--cw-text)] disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${loadingDiag ? 'animate-spin' : ''}`} />
                刷新检测
              </button>
            </div>

            {diagError && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300">
                <span className="inline-flex items-center gap-1.5">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  {diagError}
                </span>
                <button
                  type="button"
                  onClick={() => void loadDeliveryProfile()}
                  className="shrink-0 underline hover:text-rose-200"
                >
                  重试
                </button>
              </div>
            )}

            {diag && (
              <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
                <span className="inline-flex items-center gap-1.5">
                  {!diag.repoExists ? (
                    <>
                      <AlertCircle className="h-3.5 w-3.5 text-rose-400" />
                      <span className="text-rose-300">仓库状态：目录不存在</span>
                    </>
                  ) : !diag.isGitRepo ? (
                    <>
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                      <span className="text-amber-300">仓库状态：尚未检测到 Git 仓库</span>
                    </>
                  ) : (
                    <>
                      <GitBranch className="h-3.5 w-3.5 text-emerald-400" />
                      <span>Git 已就绪 ({diag.currentBranch || 'HEAD'})</span>
                    </>
                  )}
                </span>

                {diag.isGitRepo && (
                  <span className="inline-flex items-center gap-1.5">
                    {diag.detectedGithubRepo ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5 text-cyan-400" />
                        <span>
                          远端 {diag.remoteName || 'origin'}：
                          <code className="font-mono text-cyan-300">{diag.detectedGithubRepo}</code>
                        </span>
                      </>
                    ) : diag.remoteUrl ? (
                      <span className="text-[var(--cw-text-muted)]">
                        远端 {diag.remoteName}：<code className="font-mono">{diag.remoteUrl}</code>
                      </span>
                    ) : (
                      <>
                        <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                        <span className="text-amber-300">未配置 Git 远端 (origin)</span>
                      </>
                    )}
                  </span>
                )}

                <span className="inline-flex items-center gap-1.5">
                  {diag.ghCliStatus === 'authed' ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  ) : diag.ghCliStatus === 'not_installed' ? (
                    <XCircle className="h-3.5 w-3.5 text-rose-400" />
                  ) : diag.ghCliStatus === 'unauthenticated' ? (
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                  ) : (
                    <AlertCircle className="h-3.5 w-3.5 text-rose-400" />
                  )}
                  <span>GitHub CLI：{diag.ghCliMessage}</span>
                </span>
              </div>
            )}
          </div>

          {/* Delivery Profile Form */}
          <form onSubmit={handleSave} className="cw-glass space-y-4 rounded-2xl p-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <label className="text-[var(--cw-text-muted)]">GitHub 仓库 (owner/repo)</label>
                  {!profile.githubRepo?.trim() && diag?.detectedGithubRepo && (
                    <button
                      type="button"
                      onClick={() =>
                        setProfile({ ...profile, githubRepo: diag.detectedGithubRepo || '' })
                      }
                      className="text-[11px] text-blue-400 hover:text-blue-300 hover:underline"
                    >
                      填入检测到的 {diag.detectedGithubRepo}
                    </button>
                  )}
                </div>
                <input
                  value={profile.githubRepo || ''}
                  onChange={(e) => setProfile({ ...profile, githubRepo: e.target.value })}
                  placeholder={diag?.detectedGithubRepo || 'owner/repo'}
                  className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-bg)]/60 px-3 py-2 font-mono outline-none focus:border-blue-500/60"
                />
                {diag?.githubRepoMismatch && diag.detectedGithubRepo && (
                  <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-300">
                    <span>
                      当前填写与本地远端 {diag.remoteName || 'origin'}（
                      <code className="font-mono">{diag.detectedGithubRepo}</code>）不一致
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setProfile({ ...profile, githubRepo: diag.detectedGithubRepo || '' })
                      }
                      className="shrink-0 font-medium text-amber-200 underline hover:text-white"
                    >
                      同步为 {diag.detectedGithubRepo}
                    </button>
                  </div>
                )}
              </div>
              <div>
                <label className="mb-1 block text-[var(--cw-text-muted)]">审查官最大阻断轮次</label>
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
                      className="h-4 w-4 accent-blue-500"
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
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-5 py-2 font-medium text-white hover:bg-blue-500 disabled:opacity-50"
              >
                <Save className="h-3.5 w-3.5" />
                {saving ? '保存中...' : '保存交付配置'}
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
                      tgEnabled ? 'bg-blue-500' : 'bg-slate-600/60'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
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
                    className="inline-flex items-center gap-1 rounded-lg bg-blue-600/90 px-3 py-1 text-white hover:bg-blue-500"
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
                      fsEnabled ? 'bg-blue-500' : 'bg-slate-600/60'
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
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
                    className="inline-flex items-center gap-1 rounded-lg bg-blue-600/90 px-3 py-1 text-white hover:bg-blue-500"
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
                  const goalTitle = run.goalId
                    ? goals.find((g) => g.id === run.goalId)?.title || run.goalId
                    : null;
                  const smokeCls =
                    run.stage === 'failed'
                      ? 'text-rose-300'
                      : run.stage === 'blocked'
                        ? 'text-amber-300'
                        : 'text-[var(--cw-text-muted)]';
                  return (
                    <div
                      key={run.id}
                      className="rounded-xl border border-[var(--cw-border)] bg-[var(--cw-bg)]/45 p-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${meta.cls}`}>
                            {meta.label}
                          </span>
                          <span className="font-mono text-[11px] text-[var(--cw-text-muted)]">
                            审查轮次 {run.reviewRound}/{run.maxReviewRounds}
                          </span>
                          {goalTitle && (
                            <span className="max-w-[220px] truncate rounded-full border border-[var(--cw-border)] px-2 py-0.5 text-[10.5px] text-[var(--cw-text-muted)]">
                              目标：{goalTitle}
                            </span>
                          )}
                          {run.prUrl && (
                            <a
                              href={run.prUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded-full bg-cyan-500/15 px-2 py-0.5 text-[10.5px] text-cyan-300 hover:bg-cyan-500/25"
                            >
                              <span>PR 链接</span>
                              <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          )}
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
                        <p className={`mt-1.5 text-[11px] ${smokeCls}`}>{run.smokeStatus}</p>
                      )}
                      {run.reviewSummary && (
                        <div className="mt-1.5 max-h-36 overflow-y-auto whitespace-pre-wrap rounded-lg bg-[var(--cw-surface)]/50 p-2 text-[11px] text-[var(--cw-text-muted)]">
                          {run.reviewSummary}
                        </div>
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
