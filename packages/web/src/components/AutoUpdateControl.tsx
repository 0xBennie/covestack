import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  ArrowUpCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  GitBranch,
  Loader2,
  RefreshCw,
  Terminal,
  X,
} from 'lucide-react';
import type { AppUpdateStep } from '@coveworker/shared';
import { useCoveStore } from '../store/useCoveStore';

const CHECK_INTERVAL_OPTIONS = [
  { label: '1分钟', ms: 60_000 },
  { label: '5分钟', ms: 300_000 },
  { label: '15分钟', ms: 900_000 },
  { label: '30分钟', ms: 1_800_000 },
];

const PIPELINE_STEPS: { key: AppUpdateStep; label: string }[] = [
  { key: 'fetching', label: '拉取远端更新' },
  { key: 'stashing', label: '暂存本地改动' },
  { key: 'pulling', label: '合并最新代码' },
  { key: 'installing', label: '更新项目依赖' },
  { key: 'building', label: '重新编译构建' },
  { key: 'unstashing', label: '恢复本地改动' },
  { key: 'restarting', label: '重启服务并刷新' },
];

function formatRelativeTime(input: number | string | null | undefined): string {
  if (!input) return '—';
  const ts = typeof input === 'number' ? input : Date.parse(input);
  if (!Number.isFinite(ts)) return '—';
  const diffSec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const diffDay = Math.floor(diffHour / 24);
  return `${diffDay} 天前`;
}

export const AutoUpdateControl: React.FC = () => {
  const {
    appUpdate,
    daemonOnline,
    checkForUpdates,
    applyAppUpdate,
    updateAutoCheckConfig,
  } = useCoveStore();

  const [modalOpen, setModalOpen] = useState(false);
  const [autoStash, setAutoStash] = useState(false);
  const [showLogs, setShowLogs] = useState(false);

  const phase = appUpdate?.phase ?? 'idle';
  const isChecking = phase === 'checking';
  const isUpdating = phase === 'updating' || phase === 'restarting';
  const hasUpdate = Boolean(appUpdate?.hasUpdate);
  const isError = phase === 'error';
  const isSupported = appUpdate ? appUpdate.supported : true;
  const dirtyWorkingTree = Boolean(appUpdate?.dirtyWorkingTree);
  const aheadCount = appUpdate?.aheadCount ?? 0;

  const canOneClickApply =
    Boolean(appUpdate?.supported) &&
    hasUpdate &&
    !isUpdating &&
    aheadCount === 0 &&
    (!dirtyWorkingTree || autoStash);

  const handleQuickApply = (e: React.MouseEvent) => {
    e.stopPropagation();
    setModalOpen(true);
    if (!dirtyWorkingTree && aheadCount === 0 && !isUpdating) {
      void applyAppUpdate(false);
    }
  };

  const activeStepIndex = appUpdate?.step
    ? PIPELINE_STEPS.findIndex((s) => s.key === appUpdate.step)
    : -1;

  return (
    <>
      <div className="mx-2.5 mb-1.5">
        {isUpdating ? (
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="flex w-full items-center justify-between rounded-xl border border-sky-500/35 bg-sky-500/10 px-3 py-2 text-xs text-sky-400 transition hover:bg-sky-500/15"
          >
            <span className="flex min-w-0 items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
              <span className="truncate font-medium">
                {appUpdate?.stepLabel || '正在更新…'}
              </span>
            </span>
            <span className="ml-2 shrink-0 text-[10px] opacity-80">进度</span>
          </button>
        ) : hasUpdate ? (
          <div
            onClick={() => setModalOpen(true)}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setModalOpen(true);
              }
            }}
            className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-2 text-xs transition hover:bg-emerald-500/15"
          >
            <span className="flex min-w-0 items-center gap-1.5 text-emerald-400">
              <span className="relative flex h-2 w-2 shrink-0">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
              </span>
              <ArrowUpCircle className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate font-medium">发现新版本</span>
              <span className="shrink-0 rounded-full bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[10px] leading-none text-emerald-300">
                +{appUpdate?.behindCount ?? 1}
              </span>
            </span>
            <button
              type="button"
              onClick={handleQuickApply}
              className="shrink-0 rounded-full bg-emerald-500 px-2.5 py-1 text-[10.5px] font-semibold text-slate-950 shadow-sm transition hover:bg-emerald-400"
            >
              一键更新
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            title="检测 GitHub 仓库更新并一键升级"
            className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-xs text-[var(--cw-text-muted)] transition hover:bg-[var(--cw-surface-hover)] hover:text-[var(--cw-text)]"
          >
            <span className="flex items-center gap-2">
              {isChecking ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin text-sky-400" />
              ) : isError ? (
                <AlertCircle className="h-3.5 w-3.5 text-amber-400" />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" />
              )}
              <span>{isChecking ? '检测更新中…' : '自动更新'}</span>
            </span>
            <span className="max-w-[116px] truncate font-mono text-[10px] opacity-65">
              {isError
                ? '检测失败'
                : !isSupported
                  ? '不可用'
                  : appUpdate?.localShortCommit
                    ? `v${appUpdate.currentVersion} · ${appUpdate.localShortCommit}`
                    : appUpdate?.currentVersion
                      ? `v${appUpdate.currentVersion}`
                      : daemonOnline
                        ? '待检测'
                        : '离线'}
            </span>
          </button>
        )}
      </div>

      {modalOpen &&
        createPortal(
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) setModalOpen(false);
            }}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-sm"
          >
            <div className="cw-popover cw-modal-pop flex max-h-[86vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl">
              {/* Header */}
              <div className="flex items-center justify-between border-b border-[var(--cw-border)] px-5 py-3.5">
                <div className="flex items-center gap-2.5">
                  <ArrowUpCircle className="h-4 w-4 text-emerald-400" />
                  <h3 className="text-sm font-semibold">自动更新</h3>
                  {appUpdate?.repoSlug && appUpdate.repoUrl ? (
                    <a
                      href={appUpdate.repoUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-full bg-[var(--cw-surface-hover)] px-2 py-0.5 font-mono text-[10.5px] text-[var(--cw-text-muted)] transition hover:text-[var(--cw-text)]"
                    >
                      <span>{appUpdate.repoSlug}</span>
                      <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-full p-1 text-[var(--cw-text-muted)] hover:bg-[var(--cw-surface-hover)] hover:text-[var(--cw-text)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Body */}
              <div className="space-y-3.5 overflow-y-auto px-5 py-4 text-xs">
                {/* Version & Commit Summary */}
                <div className="cw-soft-card border border-[var(--cw-border)] p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--cw-surface-hover)] px-2 py-0.5 font-mono text-[11px] text-[var(--cw-text)]">
                        <GitBranch className="h-3 w-3 text-sky-400" />
                        <span>{appUpdate?.branch || 'main'}</span>
                      </span>
                      <span className="font-mono text-[11px] text-[var(--cw-text-muted)]">
                        v{appUpdate?.currentVersion || '0.1.0'}
                      </span>
                    </div>
                    {phase === 'up_to_date' && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>已是最新</span>
                      </span>
                    )}
                    {phase === 'available' && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-400">
                        领先 {appUpdate?.behindCount} 个提交
                      </span>
                    )}
                    {phase === 'updated' && (
                      <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>更新完成</span>
                      </span>
                    )}
                  </div>

                  <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div className="rounded-xl bg-[var(--cw-bg)]/45 px-3 py-2">
                      <div className="text-[10px] text-[var(--cw-text-faint)]">当前本地版本</div>
                      <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[11.5px] font-medium text-[var(--cw-text)]">
                        <span>{appUpdate?.localShortCommit || '—'}</span>
                        {appUpdate?.localCommitDate && (
                          <span className="font-sans text-[10px] font-normal text-[var(--cw-text-faint)]">
                            · {formatRelativeTime(appUpdate.localCommitDate)}
                          </span>
                        )}
                      </div>
                      {appUpdate?.localCommitSubject && (
                        <div className="mt-0.5 truncate text-[11px] text-[var(--cw-text-muted)]">
                          {appUpdate.localCommitSubject}
                        </div>
                      )}
                    </div>

                    <div className="rounded-xl bg-[var(--cw-bg)]/45 px-3 py-2">
                      <div className="flex items-center justify-between text-[10px] text-[var(--cw-text-faint)]">
                        <span>GitHub 远端最新</span>
                        {appUpdate?.compareUrl && (
                          <a
                            href={appUpdate.compareUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-0.5 text-sky-400 hover:underline"
                          >
                            <span>查看 Diff</span>
                            <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[11.5px] font-medium text-[var(--cw-text)]">
                        <span>{appUpdate?.remoteShortCommit || '未检测'}</span>
                        {appUpdate?.remoteCommitDate && (
                          <span className="font-sans text-[10px] font-normal text-[var(--cw-text-faint)]">
                            · {formatRelativeTime(appUpdate.remoteCommitDate)}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 truncate text-[11px] text-[var(--cw-text-muted)]">
                        {appUpdate?.remoteCommitSubject || '点击下方「立即检测」同步远端状态'}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Live Progress Pipeline */}
                {isUpdating && (
                  <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 p-3.5">
                    <div className="flex items-center gap-2 font-medium text-sky-300">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>{appUpdate?.stepLabel || '正在执行自动更新…'}</span>
                    </div>
                    <div className="mt-2.5 space-y-1.5">
                      {PIPELINE_STEPS.filter((s) => {
                        if (s.key === 'stashing' || s.key === 'unstashing') {
                          return dirtyWorkingTree || appUpdate?.step === s.key;
                        }
                        if (s.key === 'installing') {
                          return appUpdate?.needsInstall || appUpdate?.step === 'installing';
                        }
                        return true;
                      }).map((s) => {
                        const idx = PIPELINE_STEPS.findIndex((x) => x.key === s.key);
                        const isDone = activeStepIndex > idx;
                        const isActive = activeStepIndex === idx;
                        return (
                          <div
                            key={s.key}
                            className={`flex items-center gap-2 text-[11px] ${
                              isActive
                                ? 'font-medium text-sky-300'
                                : isDone
                                  ? 'text-emerald-400'
                                  : 'text-[var(--cw-text-faint)]'
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                isActive
                                  ? 'animate-pulse bg-sky-400'
                                  : isDone
                                    ? 'bg-emerald-400'
                                    : 'bg-[var(--cw-border-strong)]'
                              }`}
                            />
                            <span>{s.label}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Pending Commits */}
                {appUpdate && appUpdate.pendingCommits.length > 0 && (
                  <div>
                    <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-[var(--cw-text-muted)]">
                      <span>待更新提交（最近 {appUpdate.pendingCommits.length} 条）</span>
                      {appUpdate.needsInstall && (
                        <span className="rounded-full bg-sky-500/15 px-2 py-0.5 text-[10px] text-sky-400">
                          包含依赖更新
                        </span>
                      )}
                    </div>
                    <div className="max-h-40 space-y-1 overflow-y-auto rounded-xl border border-[var(--cw-border)] bg-[var(--cw-bg)]/40 p-2">
                      {appUpdate.pendingCommits.map((c) => (
                        <div
                          key={c.sha}
                          className="flex items-baseline justify-between gap-2 rounded-lg px-2 py-1 text-[11px] hover:bg-[var(--cw-surface-hover)]"
                        >
                          <div className="min-w-0 flex-1 truncate">
                            <span className="mr-2 font-mono text-[10.5px] text-emerald-400">
                              {c.shortSha}
                            </span>
                            <span className="text-[var(--cw-text)]">{c.subject}</span>
                          </div>
                          <span className="shrink-0 text-[10px] text-[var(--cw-text-faint)]">
                            {c.author} · {formatRelativeTime(c.date)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Warnings & Stash Option */}
                {aheadCount > 0 && (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-[11.5px] text-amber-300">
                    当前本地分支领先远端 {aheadCount} 个提交。为避免覆盖本地提交，请先手动合并/推送后再更新。
                  </div>
                )}

                {dirtyWorkingTree && hasUpdate && (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-[11.5px]">
                    <div className="font-medium text-amber-300">
                      检测到本地工作区有 {appUpdate?.dirtyFileCount} 处未提交改动
                    </div>
                    <label className="mt-2 flex cursor-pointer items-center gap-2 text-[11px] text-[var(--cw-text)]">
                      <input
                        type="checkbox"
                        checked={autoStash}
                        onChange={(e) => setAutoStash(e.target.checked)}
                        className="h-3.5 w-3.5 rounded accent-emerald-500"
                      />
                      <span>自动暂存本地改动并在更新后恢复 (git stash)</span>
                    </label>
                  </div>
                )}

                {appUpdate?.needsDesktopRebuild && (
                  <div className="rounded-xl border border-sky-500/25 bg-sky-500/10 px-3.5 py-2.5 text-[11px] text-sky-300">
                    本次更新包含 <code className="font-mono">src-tauri/</code> 桌面壳改动。Web 与
                    Daemon 会自动更新；如需刷新原生 macOS `.app` 外壳，更新后可执行{' '}
                    <code className="font-mono">./scripts/install-macos-app.sh</code>。
                  </div>
                )}

                {appUpdate?.stashRef && (
                  <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-[11px] text-amber-300">
                    暂存改动保留在 <code className="font-mono">{appUpdate.stashRef}</code>
                    ，如恢复时出现冲突请手动处理。
                  </div>
                )}

                {/* Error & Logs */}
                {isError && appUpdate?.lastError && (
                  <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-[11.5px] text-rose-300">
                    <div className="font-medium">更新/检测失败</div>
                    <div className="mt-1 break-words opacity-90">{appUpdate.lastError}</div>
                  </div>
                )}

                {appUpdate?.lastOutputTail && (
                  <div>
                    <button
                      type="button"
                      onClick={() => setShowLogs((v) => !v)}
                      className="inline-flex items-center gap-1.5 text-[11px] text-[var(--cw-text-muted)] hover:text-[var(--cw-text)]"
                    >
                      {showLogs ? (
                        <ChevronDown className="h-3 w-3" />
                      ) : (
                        <ChevronRight className="h-3 w-3" />
                      )}
                      <Terminal className="h-3 w-3" />
                      <span>查看最近执行输出</span>
                    </button>
                    {showLogs && (
                      <pre className="mt-1.5 max-h-40 overflow-auto rounded-xl border border-[var(--cw-border)] bg-black/45 p-2.5 font-mono text-[10.5px] leading-relaxed text-slate-300">
                        {appUpdate.lastOutputTail}
                      </pre>
                    )}
                  </div>
                )}

                {/* Periodic Check Settings */}
                <div className="cw-soft-card border border-[var(--cw-border)] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="font-medium text-[var(--cw-text)]">
                        定时检测 GitHub 仓库变动
                      </div>
                      <div className="mt-0.5 text-[10.5px] text-[var(--cw-text-faint)]">
                        上次检测：{formatRelativeTime(appUpdate?.lastCheckedAt)}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={!isSupported}
                      onClick={() =>
                        void updateAutoCheckConfig({
                          autoCheckEnabled: !(appUpdate?.autoCheckEnabled ?? true),
                        })
                      }
                      className={`rounded-full px-3 py-1 text-[11px] font-medium transition disabled:opacity-40 ${
                        appUpdate?.autoCheckEnabled
                          ? 'bg-emerald-500/20 text-emerald-400'
                          : 'bg-[var(--cw-surface-hover)] text-[var(--cw-text-muted)]'
                      }`}
                    >
                      {appUpdate?.autoCheckEnabled ? '已开启' : '已暂停'}
                    </button>
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <span className="mr-1 text-[10.5px] text-[var(--cw-text-faint)]">
                      检测间隔：
                    </span>
                    {CHECK_INTERVAL_OPTIONS.map((opt) => {
                      const active = appUpdate?.checkIntervalMs === opt.ms;
                      return (
                        <button
                          key={opt.ms}
                          type="button"
                          disabled={!isSupported}
                          onClick={() =>
                            void updateAutoCheckConfig({ checkIntervalMs: opt.ms })
                          }
                          className={`rounded-full px-2.5 py-0.5 text-[10.5px] transition disabled:opacity-40 ${
                            active
                              ? 'bg-[var(--cw-active-pill)] font-medium text-[var(--cw-active-pill-text)]'
                              : 'bg-[var(--cw-surface-hover)] text-[var(--cw-text-muted)] hover:text-[var(--cw-text)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Footer */}
              <div className="flex items-center justify-between gap-2 border-t border-[var(--cw-border)] px-5 py-3">
                <button
                  type="button"
                  disabled={isChecking || isUpdating || !isSupported}
                  onClick={() => void checkForUpdates(false)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--cw-border)] bg-[var(--cw-surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--cw-text)] transition hover:bg-[var(--cw-surface-hover)] disabled:opacity-45"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${isChecking ? 'animate-spin' : ''}`} />
                  <span>{isChecking ? '检测中…' : '立即检测'}</span>
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="rounded-full px-3 py-1.5 text-xs text-[var(--cw-text-muted)] hover:bg-[var(--cw-surface-hover)]"
                  >
                    关闭
                  </button>
                  {hasUpdate && (
                    <button
                      type="button"
                      disabled={!canOneClickApply}
                      onClick={() => void applyAppUpdate(autoStash)}
                      className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-slate-950 shadow-sm transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {isUpdating ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ArrowUpCircle className="h-3.5 w-3.5" />
                      )}
                      <span>{isUpdating ? '更新中…' : '一键更新'}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};
