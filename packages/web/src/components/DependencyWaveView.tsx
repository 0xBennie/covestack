import React, { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  FileText,
  Flame,
  GitBranch,
  Layers,
  Lock,
  Users,
} from 'lucide-react';
import type { Goal, GoalDependency, GoalStatus, Role } from '@coveworker/shared';
import { MascotAvatar } from './MascotAvatar';

interface DependencyWaveViewProps {
  goals: Goal[];
  dependencies: GoalDependency[];
  roles: Role[];
  onOpenTaskCabin: (goalId: string) => void;
  onOpenTaskSheet: (goal: Goal) => void;
}

interface ComputedEdgeLine {
  id: string;
  fromGoalId: string;
  toGoalId: string;
  kind: GoalDependency['kind'];
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  isBlockingActive: boolean;
  isCritical: boolean;
}

const STATUS_DOT: Record<GoalStatus, { label: string; cls: string }> = {
  not_started: { label: '未开始', cls: 'bg-slate-400/70' },
  developing: { label: '推进中', cls: 'bg-blue-400' },
  awaiting_test: { label: '待测试', cls: 'bg-cyan-400' },
  testing: { label: '测试中', cls: 'bg-cyan-400' },
  awaiting_acceptance: { label: '待验收', cls: 'bg-violet-400' },
  needs_decision: { label: '待拍板', cls: 'bg-amber-400' },
  done: { label: '已完成', cls: 'bg-emerald-400' },
};

const STAGE_LABELS = ['规划', '开发', '测试', '验收'] as const;

function getStageProgressIndex(status: GoalStatus): number {
  switch (status) {
    case 'not_started':
      return 0;
    case 'developing':
    case 'needs_decision':
      return 1;
    case 'awaiting_test':
    case 'testing':
      return 2;
    case 'awaiting_acceptance':
      return 3;
    case 'done':
      return 4;
    default:
      return 0;
  }
}

export const DependencyWaveView: React.FC<DependencyWaveViewProps> = ({
  goals,
  dependencies,
  roles,
  onOpenTaskCabin,
  onOpenTaskSheet,
}) => {
  const [groupMode, setGroupMode] = useState<'wave' | 'genie'>('wave');
  const [highlightCritical, setHighlightCritical] = useState(true);
  const [onlyBottlenecks, setOnlyBottlenecks] = useState(false);
  const [hoveredGoalId, setHoveredGoalId] = useState<string | null>(null);
  const [edgeLines, setEdgeLines] = useState<ComputedEdgeLine[]>([]);
  const [svgSize, setSvgSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const roleMap = useMemo(() => new Map(roles.map((r) => [r.id, r])), [roles]);
  const goalMap = useMemo(() => new Map(goals.map((g) => [g.id, g])), [goals]);

  const { waveByGoalId, maxWave, blockedByIds, criticalGoalIds, criticalDepIds } = useMemo(() => {
    const ids = new Set(goals.map((g) => g.id));
    const blockEdges = dependencies.filter(
      (d) => d.kind === 'blocks' && ids.has(d.fromGoalId) && ids.has(d.toGoalId)
    );

    const outgoing = new Map<string, string[]>();
    const incoming = new Map<string, string[]>();
    const indegree = new Map<string, number>();
    for (const g of goals) {
      outgoing.set(g.id, []);
      incoming.set(g.id, []);
      indegree.set(g.id, 0);
    }
    for (const e of blockEdges) {
      outgoing.get(e.fromGoalId)!.push(e.toGoalId);
      incoming.get(e.toGoalId)!.push(e.fromGoalId);
      indegree.set(e.toGoalId, (indegree.get(e.toGoalId) ?? 0) + 1);
    }

    // Topological sort + longest-path wave assignment
    const queue: string[] = [];
    const wave = new Map<string, number>();
    for (const g of goals) {
      wave.set(g.id, 0);
      if ((indegree.get(g.id) ?? 0) === 0) queue.push(g.id);
    }
    const topoOrder: string[] = [];
    while (queue.length > 0) {
      const u = queue.shift()!;
      topoOrder.push(u);
      const uWave = wave.get(u) ?? 0;
      for (const v of outgoing.get(u) ?? []) {
        if ((wave.get(v) ?? 0) < uWave + 1) {
          wave.set(v, uWave + 1);
        }
        const nextIn = (indegree.get(v) ?? 0) - 1;
        indegree.set(v, nextIn);
        if (nextIn === 0) queue.push(v);
      }
    }
    for (const g of goals) {
      if (!topoOrder.includes(g.id)) topoOrder.push(g.id);
    }

    let maxW = 0;
    for (const w of wave.values()) {
      if (w > maxW) maxW = w;
    }

    // Goals currently blocked by unfinished upstream goals
    const blocked = new Set<string>();
    for (const e of blockEdges) {
      const up = goalMap.get(e.fromGoalId);
      if (up && up.status !== 'done') {
        blocked.add(e.toGoalId);
      }
    }

    // Critical path: longest chain among unfinished goals (or all goals if all done)
    const activeSet = new Set(goals.filter((g) => g.status !== 'done').map((g) => g.id));
    const scopeSet = activeSet.size > 0 ? activeSet : ids;
    const dist = new Map<string, number>();
    const prevNode = new Map<string, string | null>();
    for (const id of topoOrder) {
      if (!scopeSet.has(id)) continue;
      dist.set(id, 1);
      prevNode.set(id, null);
    }
    for (const u of topoOrder) {
      if (!scopeSet.has(u)) continue;
      const du = dist.get(u) ?? 1;
      for (const v of outgoing.get(u) ?? []) {
        if (!scopeSet.has(v)) continue;
        if (du + 1 > (dist.get(v) ?? 1)) {
          dist.set(v, du + 1);
          prevNode.set(v, u);
        }
      }
    }
    let bestEnd: string | null = null;
    let bestLen = 0;
    for (const [id, len] of dist.entries()) {
      if (len > bestLen) {
        bestLen = len;
        bestEnd = id;
      }
    }
    const critGoals = new Set<string>();
    const critDeps = new Set<string>();
    if (bestEnd && bestLen >= 2) {
      let cur: string | null = bestEnd;
      while (cur) {
        critGoals.add(cur);
        const p: string | null = prevNode.get(cur) ?? null;
        if (p) {
          const edge = blockEdges.find((e) => e.fromGoalId === p && e.toGoalId === cur);
          if (edge) critDeps.add(edge.id);
        }
        cur = p;
      }
    }

    return {
      waveByGoalId: wave,
      maxWave: maxW,
      blockedByIds: blocked,
      criticalGoalIds: critGoals,
      criticalDepIds: critDeps,
    };
  }, [goals, dependencies, goalMap]);

  const visibleGoals = useMemo(() => {
    if (!onlyBottlenecks) return goals;
    const keep = new Set<string>();
    for (const g of goals) {
      if (
        g.status === 'needs_decision' ||
        g.runtimeHealth === 'stalled' ||
        blockedByIds.has(g.id)
      ) {
        keep.add(g.id);
      }
    }
    // Include direct upstream blockers of kept goals so dependency context remains visible
    for (const dep of dependencies) {
      if (dep.kind === 'blocks' && keep.has(dep.toGoalId)) {
        keep.add(dep.fromGoalId);
      }
    }
    return goals.filter((g) => keep.has(g.id));
  }, [goals, onlyBottlenecks, blockedByIds, dependencies]);

  const visibleGoalIds = useMemo(() => new Set(visibleGoals.map((g) => g.id)), [visibleGoals]);

  const recomputeEdges = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;
    const cRect = container.getBoundingClientRect();
    setSvgSize({ w: container.scrollWidth, h: container.scrollHeight });

    const nextLines: ComputedEdgeLine[] = [];
    for (const dep of dependencies) {
      if (!visibleGoalIds.has(dep.fromGoalId) || !visibleGoalIds.has(dep.toGoalId)) continue;
      const fromEl = cardRefs.current.get(dep.fromGoalId);
      const toEl = cardRefs.current.get(dep.toGoalId);
      if (!fromEl || !toEl) continue;

      const fRect = fromEl.getBoundingClientRect();
      const tRect = toEl.getBoundingClientRect();

      const fromCenterX = fRect.left - cRect.left + container.scrollLeft + fRect.width / 2;
      const toCenterX = tRect.left - cRect.left + container.scrollLeft + tRect.width / 2;
      const sameColumn = Math.abs(fromCenterX - toCenterX) < 40;

      const x1 = sameColumn
        ? fromCenterX
        : fRect.right - cRect.left + container.scrollLeft;
      const y1 = sameColumn
        ? fRect.bottom - cRect.top + container.scrollTop
        : fRect.top - cRect.top + container.scrollTop + fRect.height / 2;
      const x2 = sameColumn
        ? toCenterX
        : tRect.left - cRect.left + container.scrollLeft;
      const y2 = sameColumn
        ? tRect.top - cRect.top + container.scrollTop
        : tRect.top - cRect.top + container.scrollTop + tRect.height / 2;

      const upGoal = goalMap.get(dep.fromGoalId);
      const isBlockingActive = dep.kind === 'blocks' && upGoal?.status !== 'done';
      const isCritical = criticalDepIds.has(dep.id);

      nextLines.push({
        id: dep.id,
        fromGoalId: dep.fromGoalId,
        toGoalId: dep.toGoalId,
        kind: dep.kind,
        x1,
        y1,
        x2,
        y2,
        isBlockingActive,
        isCritical,
      });
    }
    setEdgeLines(nextLines);
  }, [dependencies, visibleGoalIds, goalMap, criticalDepIds]);

  useLayoutEffect(() => {
    recomputeEdges();
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => recomputeEdges());
    ro.observe(container);
    return () => ro.disconnect();
  }, [recomputeEdges, visibleGoals, groupMode]);

  const waveColumns = useMemo(() => {
    const cols: Array<{ waveIndex: number; main: Goal[]; side: Goal[] }> = [];
    for (let w = 0; w <= maxWave; w += 1) {
      const inWave = visibleGoals.filter((g) => (waveByGoalId.get(g.id) ?? 0) === w);
      if (inWave.length === 0 && visibleGoals.length > 0 && w > 0) continue;
      cols.push({
        waveIndex: w,
        main: inWave.filter((g) => g.track === 'main').sort((a, b) => a.priority - b.priority),
        side: inWave.filter((g) => g.track !== 'main').sort((a, b) => a.priority - b.priority),
      });
    }
    return cols;
  }, [visibleGoals, waveByGoalId, maxWave]);

  const genieSwimlanes = useMemo(() => {
    const lanes = new Map<string, { role: Role | null; goals: Goal[] }>();
    for (const g of visibleGoals) {
      const rid = g.assignedRoleId || g.stageAssignments?.develop || '__unassigned__';
      if (!lanes.has(rid)) {
        lanes.set(rid, {
          role: rid === '__unassigned__' ? null : roleMap.get(rid) ?? null,
          goals: [],
        });
      }
      lanes.get(rid)!.goals.push(g);
    }
    return Array.from(lanes.entries()).map(([id, data]) => ({
      id,
      role: data.role,
      goals: data.goals.sort(
        (a, b) => (waveByGoalId.get(a.id) ?? 0) - (waveByGoalId.get(b.id) ?? 0) || a.priority - b.priority
      ),
    }));
  }, [visibleGoals, roleMap, waveByGoalId]);

  const setCardRef = (goalId: string) => (el: HTMLDivElement | null) => {
    if (el) {
      cardRefs.current.set(goalId, el);
    } else {
      cardRefs.current.delete(goalId);
    }
  };

  const renderGoalNode = (g: Goal) => {
    const assigned = g.assignedRoleId ? roleMap.get(g.assignedRoleId) : undefined;
    const statusDot = STATUS_DOT[g.status] || STATUS_DOT.not_started;
    const isBlocked = blockedByIds.has(g.id);
    const isCritical = highlightCritical && criticalGoalIds.has(g.id);
    const isHoveredRelated =
      hoveredGoalId === g.id ||
      dependencies.some(
        (d) =>
          (d.fromGoalId === hoveredGoalId && d.toGoalId === g.id) ||
          (d.toGoalId === hoveredGoalId && d.fromGoalId === g.id)
      );
    const stageIdx = getStageProgressIndex(g.status);
    const cpTotal = g.checkpoints?.length ?? 0;
    const cpDone = g.checkpoints?.filter((c) => c.status === 'passed').length ?? 0;
    const isSide = g.track !== 'main';

    return (
      <div
        key={g.id}
        ref={setCardRef(g.id)}
        onMouseEnter={() => setHoveredGoalId(g.id)}
        onMouseLeave={() => setHoveredGoalId(null)}
        onClick={() => onOpenTaskCabin(g.id)}
        title="点击进入任务协作舱"
        className={`relative z-10 cursor-pointer rounded-2xl border transition ${
          isSide ? 'px-3 py-2.5' : 'p-3.5'
        } ${
          isCritical
            ? 'border-amber-400/70 bg-amber-500/[0.06] shadow-[0_0_16px_rgba(245,158,11,0.12)]'
            : isBlocked
              ? 'border-rose-500/45 bg-rose-500/[0.04]'
              : 'border-[var(--cw-border)] bg-[var(--cw-surface)] hover:border-[var(--cw-border-strong)]'
        } ${isHoveredRelated ? 'ring-1 ring-blue-400/60' : ''} ${
          g.status === 'done' ? 'opacity-50 saturate-50 hover:opacity-90' : ''
        }`}
      >
        {/* Top Meta Row */}
        <div className="mb-1.5 flex items-center justify-between gap-1.5 text-[10px]">
          <div className="flex flex-wrap items-center gap-1">
            <span className="rounded bg-[var(--cw-surface-hover)] px-1.5 py-0.5 font-mono font-semibold text-[var(--cw-text-muted)]">
              P{g.priority}
            </span>
            {g.assessment?.complexity && (
              <span className="rounded bg-blue-500/12 px-1.5 py-0.5 font-mono text-blue-400">
                {g.assessment.complexity}
              </span>
            )}
            <span
              className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 ${
                isSide ? 'bg-emerald-500/12 text-emerald-400' : 'bg-blue-500/12 text-blue-400'
              }`}
            >
              {isSide ? (g.track === 'watcher' ? '哨兵' : '支线') : '主线'}
            </span>
            {isBlocked && (
              <span className="inline-flex items-center gap-0.5 rounded-full bg-rose-500/15 px-1.5 py-0.5 text-rose-400">
                <Lock className="h-2.5 w-2.5" />
                阻塞中
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenTaskSheet(g);
            }}
            className="inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-[10px] text-[var(--cw-text-muted)] hover:bg-[var(--cw-surface-hover)] hover:text-[var(--cw-text)]"
          >
            <FileText className="h-2.5 w-2.5" />
            任务单
          </button>
        </div>

        {/* Title */}
        <div className="flex items-start gap-2">
          <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${statusDot.cls}`} />
          <div className="min-w-0 flex-1">
            <div className={`${isSide ? 'text-xs' : 'text-[13px]'} leading-snug font-semibold`}>
              {g.title}
            </div>
          </div>
        </div>

        {/* 4-Stage Mini Bar for Main Quests */}
        {!isSide && (
          <div className="mt-2.5 grid grid-cols-4 gap-1">
            {STAGE_LABELS.map((label, idx) => {
              const reached = stageIdx > idx;
              const active = stageIdx === idx && g.status !== 'done';
              return (
                <div key={label} className="flex flex-col gap-0.5">
                  <div
                    className={`h-1 rounded-full ${
                      reached
                        ? 'bg-emerald-400'
                        : active
                          ? 'bg-blue-500'
                          : 'bg-[var(--cw-border-strong)]'
                    }`}
                  />
                  <span className="text-[9.5px] text-[var(--cw-text-faint)]">{label}</span>
                </div>
              );
            })}
          </div>
        )}

        {/* Footer: Genie + Checkpoints + Live Health */}
        <div className="mt-2.5 flex items-center justify-between gap-2 text-[10.5px] text-[var(--cw-text-muted)]">
          <div className="flex min-w-0 items-center gap-1.5">
            {assigned ? (
              <>
                <MascotAvatar
                  avatarKey={assigned.avatarKey}
                  accentColor={assigned.accentColor}
                  size={16}
                  working={g.runtimeHealth === 'active'}
                />
                <span className="truncate">{assigned.name}</span>
              </>
            ) : (
              <span className="text-[var(--cw-text-faint)]">待指派</span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {cpTotal > 0 && (
              <span className="rounded bg-[var(--cw-surface-hover)] px-1.5 py-0.5 font-mono text-[10px]">
                ✓ {cpDone}/{cpTotal}
              </span>
            )}
            {g.runtimeHealth === 'active' && (
              <Activity className="h-3 w-3 animate-pulse text-emerald-400" />
            )}
            {g.runtimeHealth === 'stalled' && (
              <AlertTriangle className="h-3 w-3 text-amber-400" />
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {/* Topology Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--cw-border)] px-6 py-2.5 text-xs">
        <div className="flex items-center gap-1.5">
          <div className="flex items-center rounded-xl border border-[var(--cw-border)] bg-[var(--cw-surface)] p-0.5">
            <button
              type="button"
              onClick={() => setGroupMode('wave')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] transition ${
                groupMode === 'wave'
                  ? 'bg-blue-600 font-medium text-white'
                  : 'text-[var(--cw-text-muted)] hover:text-[var(--cw-text)]'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              按波次（主/支线）
            </button>
            <button
              type="button"
              onClick={() => setGroupMode('genie')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11.5px] transition ${
                groupMode === 'genie'
                  ? 'bg-blue-600 font-medium text-white'
                  : 'text-[var(--cw-text-muted)] hover:text-[var(--cw-text)]'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              按 Genie 泳道
            </button>
          </div>
          <span className="ml-2 text-[11px] text-[var(--cw-text-faint)]">
            {dependencies.length} 条依赖 · 自动拓扑排序
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setHighlightCritical((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] transition ${
              highlightCritical
                ? 'bg-amber-500/20 text-amber-400 ring-1 ring-amber-400/40'
                : 'text-[var(--cw-text-muted)] hover:bg-[var(--cw-surface-hover)]'
            }`}
          >
            <Flame className="h-3 w-3" />
            高亮关键路径
          </button>
          <button
            type="button"
            onClick={() => setOnlyBottlenecks((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11px] transition ${
              onlyBottlenecks
                ? 'bg-rose-500/20 text-rose-400 ring-1 ring-rose-400/40'
                : 'text-[var(--cw-text-muted)] hover:bg-[var(--cw-surface-hover)]'
            }`}
          >
            <AlertTriangle className="h-3 w-3" />
            只看卡点 / 待拍板
          </button>
        </div>
      </div>

      {/* Scrollable DAG Canvas + Single-Layer SVG Overlay */}
      <div
        ref={containerRef}
        onScroll={recomputeEdges}
        className="relative flex-1 overflow-auto px-6 py-5"
      >
        {/* Single-layer SVG Bezier Dependency Lines */}
        {svgSize.w > 0 && edgeLines.length > 0 && (
          <svg
            width={svgSize.w}
            height={svgSize.h}
            className="pointer-events-none absolute top-0 left-0 z-0"
          >
            <defs>
              <marker
                id="dep-arrow-block"
                markerWidth="8"
                markerHeight="8"
                refX="6"
                refY="4"
                orient="auto"
              >
                <path d="M0,1 L7,4 L0,7 Z" fill="#f43f5e" />
              </marker>
              <marker
                id="dep-arrow-crit"
                markerWidth="8"
                markerHeight="8"
                refX="6"
                refY="4"
                orient="auto"
              >
                <path d="M0,1 L7,4 L0,7 Z" fill="#f59e0b" />
              </marker>
              <marker
                id="dep-arrow-done"
                markerWidth="8"
                markerHeight="8"
                refX="6"
                refY="4"
                orient="auto"
              >
                <path d="M0,1 L7,4 L0,7 Z" fill="#10b981" />
              </marker>
              <marker
                id="dep-arrow-rel"
                markerWidth="8"
                markerHeight="8"
                refX="6"
                refY="4"
                orient="auto"
              >
                <path d="M0,1 L7,4 L0,7 Z" fill="#64748b" />
              </marker>
            </defs>

            {edgeLines.map((line) => {
              const dx = Math.max(40, Math.abs(line.x2 - line.x1) * 0.45);
              const d = `M ${line.x1} ${line.y1} C ${line.x1 + dx} ${line.y1}, ${line.x2 - dx} ${line.y2}, ${line.x2} ${line.y2}`;
              const isRelates = line.kind === 'relates';
              const isHighlighted =
                hoveredGoalId &&
                (line.fromGoalId === hoveredGoalId || line.toGoalId === hoveredGoalId);
              const showCrit = highlightCritical && line.isCritical;

              const stroke = isRelates
                ? '#64748b'
                : showCrit
                  ? '#f59e0b'
                  : line.isBlockingActive
                    ? '#f43f5e'
                    : '#10b981';

              const markerEnd = isRelates
                ? 'url(#dep-arrow-rel)'
                : showCrit
                  ? 'url(#dep-arrow-crit)'
                  : line.isBlockingActive
                    ? 'url(#dep-arrow-block)'
                    : 'url(#dep-arrow-done)';

              return (
                <path
                  key={line.id}
                  d={d}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={isHighlighted || showCrit ? 2.4 : 1.6}
                  strokeOpacity={hoveredGoalId && !isHighlighted ? 0.25 : 0.78}
                  strokeDasharray={isRelates ? '5 4' : undefined}
                  markerEnd={markerEnd}
                />
              );
            })}
          </svg>
        )}

        {visibleGoals.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-[var(--cw-text-faint)]">
            <GitBranch className="h-6 w-6 opacity-50" />
            <span>{onlyBottlenecks ? '当前没有卡点或待拍板任务' : '暂无任务目标'}</span>
          </div>
        ) : groupMode === 'wave' ? (
          <div className="relative z-10 flex min-w-max items-start gap-6">
            {waveColumns.map((col) => (
              <div
                key={col.waveIndex}
                className="cw-glass flex w-[280px] shrink-0 flex-col gap-3 rounded-2xl p-3.5"
              >
                <div className="flex items-center justify-between border-b border-[var(--cw-border)] pb-2">
                  <span className="text-xs font-semibold">Wave {col.waveIndex + 1}</span>
                  <span className="rounded-full bg-[var(--cw-surface-hover)] px-2 py-0.5 text-[10px] text-[var(--cw-text-muted)]">
                    {col.main.length + col.side.length} 项
                  </span>
                </div>

                {col.main.length > 0 && (
                  <div className="space-y-2.5">
                    <div className="text-[10px] font-medium text-blue-400">主线任务</div>
                    {col.main.map(renderGoalNode)}
                  </div>
                )}

                {col.side.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[10px] font-medium text-emerald-400">支线 / 值守</div>
                    {col.side.map(renderGoalNode)}
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="relative z-10 space-y-4">
            {genieSwimlanes.map((lane) => (
              <div key={lane.id} className="cw-glass rounded-2xl p-4">
                <div className="mb-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    {lane.role ? (
                      <MascotAvatar
                        avatarKey={lane.role.avatarKey}
                        accentColor={lane.role.accentColor}
                        size={22}
                      />
                    ) : (
                      <span className="h-5 w-5 rounded-full border border-dashed border-[var(--cw-border-strong)]" />
                    )}
                    <span className="text-xs font-semibold">
                      {lane.role ? lane.role.name : '未指派 Genie'}
                    </span>
                  </div>
                  <span className="text-[11px] text-[var(--cw-text-muted)]">
                    共 {lane.goals.length} 项任务
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
                  {lane.goals.map(renderGoalNode)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
