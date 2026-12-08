import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Eye, FileCode2, GitBranch, GitCompare, RotateCcw, X } from 'lucide-react';
import type { Decision } from '@coveworker/shared';
import { api } from '../lib/api';
import { decisionSummary, mergeRequest } from '../lib/decisionSummary';
import { useCoveStore } from '../store/useCoveStore';

const RISK_LABELS: Record<Decision['riskType'], { label: string; color: string }> = {
  normal: { label: '常规确认', color: 'bg-blue-500/15 text-blue-400' },
  frontend_ux: { label: '前端主体验审阅', color: 'bg-pink-500/15 text-pink-400' },
  high_risk_guard: { label: '先问清单拦截', color: 'bg-amber-500/20 text-amber-400' },
  review_limit: { label: '审查超 2 轮裁决', color: 'bg-orange-500/20 text-orange-400' },
  db_destructive: { label: '破坏性数据库变更', color: 'bg-rose-500/20 text-rose-400' },
};

export const DecisionModal: React.FC = () => {
  const {
    activeDecisionModal,
    setActiveDecisionModal,
    activeSessionId,
    sessions,
    sendChat,
    refreshBoard,
    showToast,
  } = useCoveStore();
  const [selectedOptionId, setSelectedOptionId] = useState<string>('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [viewMode, setViewMode] = useState<'summary' | 'diff' | 'preview'>('summary');

  if (!activeDecisionModal) return null;
  const d = activeDecisionModal;
  const risk = RISK_LABELS[d.riskType] || RISK_LABELS.normal;
  const chosenOption = selectedOptionId || d.recommendation || d.options[0]?.id;
  const parsedMerge = mergeRequest(d.summary);

  const handleResolve = async (status: 'approved' | 'rejected' | 'revised') => {
    setSubmitting(true);
    try {
      await api.resolveDecision(d.id, {
        status,
        resolvedOptionId: chosenOption,
        resolutionNote: note.trim() || undefined,
      });
      await refreshBoard();
      const chosenObj = d.options.find((o) => o.id === chosenOption);
      const userNote = note.trim();
      setActiveDecisionModal(null);
      setNote('');
      setSelectedOptionId('');
      showToast(
        status === 'approved'
          ? '已批准执行，主工作台正在继续推进'
          : status === 'revised'
            ? '已退回修改，正在按补充意见调整'
            : '已驳回该提案'
      );

      // Automatically hand the decision result back to the active PMO session
      const targetSess =
        sessions.find((s) => s.id === activeSessionId && s.pmoRole !== 'archived_readonly') ||
        sessions.find((s) => s.pmoRole === 'primary');
      if (targetSess) {
        const statusText =
          status === 'approved' ? '批准执行' : status === 'revised' ? '退回调整' : '驳回方案';
        const lines = [
          `【决策卡已拍板：${statusText}】${d.title}`,
          `decisionId: ${d.id}`,
          chosenObj ? `选定方案：${chosenObj.label}` : '',
          userNote ? `补充意见：${userNote}` : '',
        ].filter(Boolean);
        void sendChat(targetSess.id, { content: lines.join('\n') });
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '操作失败');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="cw-glass flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--cw-border)] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-semibold">{d.title}</h3>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${risk.color}`}>
              {risk.label}
            </span>
          </div>
          <button
            onClick={() => setActiveDecisionModal(null)}
            className="rounded-lg p-1.5 text-[var(--cw-text-muted)] hover:bg-[var(--cw-surface-hover)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Optional switch between Summary / Diff / Live Preview */}
        {(d.diffPreview || d.previewUrl) && (
          <div className="flex items-center gap-2 border-b border-[var(--cw-border)] px-6 py-2 text-xs">
            <button
              onClick={() => setViewMode('summary')}
              className={`rounded-lg px-2.5 py-1 ${
                viewMode === 'summary'
                  ? 'bg-[var(--cw-surface-strong)] font-medium'
                  : 'text-[var(--cw-text-muted)]'
              }`}
            >
              变更摘要与选项
            </button>
            {d.diffPreview && (
              <button
                onClick={() => setViewMode('diff')}
                className={`flex items-center gap-1 rounded-lg px-2.5 py-1 ${
                  viewMode === 'diff'
                    ? 'bg-[var(--cw-surface-strong)] font-medium'
                    : 'text-[var(--cw-text-muted)]'
                }`}
              >
                <GitCompare className="h-3.5 w-3.5" />
                查看差异 Diff
              </button>
            )}
            {d.previewUrl && (
              <button
                onClick={() => setViewMode('preview')}
                className={`flex items-center gap-1 rounded-lg px-2.5 py-1 ${
                  viewMode === 'preview'
                    ? 'bg-[var(--cw-surface-strong)] font-medium'
                    : 'text-[var(--cw-text-muted)]'
                }`}
              >
                <Eye className="h-3.5 w-3.5" />
                界面预览
              </button>
            )}
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-6 py-5 text-xs">
          {viewMode === 'summary' && (
            <div className="space-y-4">
              {parsedMerge ? (
                <div className="cw-soft-card space-y-3 border border-[var(--cw-border)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[12.5px] font-semibold text-[var(--cw-text)]">
                      发起人：{parsedMerge.initiator}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 font-mono text-[11px] text-emerald-500">
                      <GitBranch className="h-3 w-3" />
                      <span>{parsedMerge.branch}</span>
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--cw-text-muted)]">
                    <span className="font-mono">
                      基线 {parsedMerge.baseCommitSha ? parsedMerge.baseCommitSha.slice(0, 7) : '未知'}
                    </span>
                    <span>→</span>
                    <span className="font-mono text-[var(--cw-text)]">
                      最新 {parsedMerge.headCommitSha ? parsedMerge.headCommitSha.slice(0, 7) : '未知'}
                    </span>
                    <span>· 共 {parsedMerge.filesChanged.length} 个变更文件</span>
                  </div>
                  {parsedMerge.filesChanged.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {parsedMerge.filesChanged.map((fp) => (
                        <span
                          key={fp}
                          className="inline-flex items-center gap-1 rounded-lg bg-[var(--cw-surface)] px-2 py-1 font-mono text-[10.5px] text-[var(--cw-text)] ring-1 ring-[var(--cw-border)]"
                        >
                          <FileCode2 className="h-3 w-3 text-blue-400" />
                          <span>{fp}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="whitespace-pre-wrap rounded-2xl border border-[var(--cw-border)] bg-[var(--cw-bg)]/40 p-4 leading-relaxed text-[var(--cw-text)]">
                  {decisionSummary(d.summary)}
                </div>
              )}

              <div className="space-y-2">
                <div className="text-[11px] font-medium text-[var(--cw-text-muted)]">
                  请选择拍板方案：
                </div>
                {d.options.map((opt) => {
                  const isRec = opt.id === d.recommendation;
                  const isSelected = chosenOption === opt.id;
                  return (
                    <label
                      key={opt.id}
                      onClick={() => setSelectedOptionId(opt.id)}
                      className={`block cursor-pointer rounded-xl border p-3.5 transition ${
                        isSelected
                          ? 'border-[var(--cw-text)] bg-[var(--cw-active-pill)]'
                          : 'border-[var(--cw-border)] bg-[var(--cw-surface)] hover:border-[var(--cw-border-strong)]'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-[13px] font-medium">{opt.label}</span>
                        {isRec && (
                          <span className="rounded-md bg-emerald-500/12 px-2 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                            推荐
                          </span>
                        )}
                      </div>
                      {opt.consequence && (
                        <p className="mt-1 text-[11.5px] text-[var(--cw-text-muted)]">
                          后果：{opt.consequence}
                        </p>
                      )}
                    </label>
                  );
                })}
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-[var(--cw-text-muted)]">
                  补充意见（若退回修改或有额外要求，可在此写给人话指令）
                </label>
                <textarea
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="例如：同意视觉基线，但把看板卡片间距调紧凑一点"
                  className="w-full rounded-xl border border-[var(--cw-border)] bg-[var(--cw-bg)]/50 px-3 py-2 outline-none focus:border-blue-500"
                />
              </div>
            </div>
          )}

          {viewMode === 'diff' && d.diffPreview && (
            <pre className="overflow-x-auto rounded-xl border border-[var(--cw-border)] bg-[var(--cw-code-bg)] p-4 font-mono text-[11px] leading-relaxed text-[var(--cw-text)]">
              {d.diffPreview}
            </pre>
          )}

          {viewMode === 'preview' && d.previewUrl && (
            <div className="h-[420px] overflow-hidden rounded-xl border border-[var(--cw-border)] bg-white">
              <iframe src={d.previewUrl} className="h-full w-full" title="Decision Preview" />
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-[var(--cw-border)] px-6 py-3.5">
          <button
            disabled={submitting}
            onClick={() => void handleResolve('rejected')}
            className="rounded-lg px-3 py-1.5 text-xs text-rose-400 hover:bg-rose-500/10"
          >
            驳回方案
          </button>
          <div className="flex items-center gap-2">
            <button
              disabled={submitting}
              onClick={() => void handleResolve('revised')}
              className="flex items-center gap-1.5 rounded-lg border border-[var(--cw-border-strong)] px-3.5 py-1.5 text-xs hover:bg-[var(--cw-surface-hover)]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              退回调整
            </button>
            <button
              disabled={submitting}
              onClick={() => void handleResolve('approved')}
              className="flex items-center gap-1.5 rounded-lg bg-[var(--cw-text)] px-4 py-1.5 text-xs font-medium text-[var(--cw-bg)] hover:opacity-90 disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>批准执行</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
