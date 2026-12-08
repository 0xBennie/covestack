import type { ServerWsEvent, TaskRun } from '@coveworker/shared';
import { mapGoalRow, mapTaskRunRow, type DbHandle } from '../db/database.js';

export class HeartbeatWatchdog {
  private timer: NodeJS.Timeout | null = null;
  private onRunStalled?: (run: TaskRun) => void;

  constructor(
    private readonly db: DbHandle,
    private readonly stallThresholdMs: number,
    private readonly intervalMs: number,
    private readonly broadcast?: (event: ServerWsEvent) => void
  ) {}

  setOnRunStalled(cb: (run: TaskRun) => void): void {
    this.onRunStalled = cb;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.checkStalledRuns();
    }, this.intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  recordHeartbeat(runId: string): void {
    const now = Date.now();
    const row = this.db
      .prepare('SELECT * FROM task_runs WHERE id = ?')
      .get(runId) as Record<string, unknown> | undefined;
    if (!row) return;

    const wasStalled = row.status === 'stalled';
    const nextStatus = wasStalled ? 'running' : String(row.status);
    this.db
      .prepare('UPDATE task_runs SET last_heartbeat_at = ?, status = ? WHERE id = ?')
      .run(now, nextStatus, runId);

    const goalId = row.goal_id as string | null;
    if (goalId) {
      this.db
        .prepare(
          `UPDATE goals SET runtime_health = 'active', last_heartbeat_at = ?, updated_at = ? WHERE id = ?`
        )
        .run(now, now, goalId);

      if (wasStalled) {
        const goalRow = this.db
          .prepare('SELECT * FROM goals WHERE id = ?')
          .get(goalId) as Record<string, unknown> | undefined;
        if (goalRow) {
          const goal = mapGoalRow(goalRow);
          this.broadcast?.({
            type: 'board:updated',
            payload: { projectId: goal.projectId, goal },
          });
        }
      }
    }
  }

  /**
   * Scans running task_runs; marks any run silent past stallThresholdMs as 'stalled'
   * and updates its linked Goal runtime_health so UI accurately highlights stalls.
   */
  checkStalledRuns(now = Date.now()): number {
    const cutoff = now - this.stallThresholdMs;
    const staleRows = this.db
      .prepare(`SELECT * FROM task_runs WHERE status = 'running' AND last_heartbeat_at < ?`)
      .all(cutoff) as Record<string, unknown>[];

    if (staleRows.length === 0) return 0;

    const markRun = this.db.prepare(`UPDATE task_runs SET status = 'stalled' WHERE id = ?`);
    const markSession = this.db.prepare(
      `UPDATE sessions SET status = 'stalled', updated_at = ? WHERE id = ? AND status = 'running'`
    );
    const markGoal = this.db.prepare(
      `UPDATE goals SET runtime_health = 'stalled', updated_at = ? WHERE id = ?`
    );

    for (const r of staleRows) {
      const run = mapTaskRunRow(r);
      markRun.run(run.id);
      markSession.run(now, run.sessionId);

      const updatedRunRow = this.db
        .prepare('SELECT * FROM task_runs WHERE id = ?')
        .get(run.id) as Record<string, unknown>;
      const updatedRun = mapTaskRunRow(updatedRunRow);
      this.broadcast?.({
        type: 'run:status',
        payload: { run: updatedRun },
      });

      if (run.goalId) {
        markGoal.run(now, run.goalId);
        const goalRow = this.db
          .prepare('SELECT * FROM goals WHERE id = ?')
          .get(run.goalId) as Record<string, unknown> | undefined;
        if (goalRow) {
          const goal = mapGoalRow(goalRow);
          this.broadcast?.({
            type: 'board:updated',
            payload: { projectId: goal.projectId, goal },
          });
        }
      }

      if (this.onRunStalled) {
        try {
          this.onRunStalled(updatedRun);
        } catch {
          // Non-fatal: watchdog must keep scanning remaining runs
        }
      }
    }

    return staleRows.length;
  }
}
