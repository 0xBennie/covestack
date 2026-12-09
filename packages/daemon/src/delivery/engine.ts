import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  DbGuardFinding,
  Decision,
  DeliveryRun,
  DeliveryStage,
  Project,
  ServerWsEvent,
} from '@coveworker/shared';
import { buildEnrichedEnv, type DaemonPaths } from '../config.js';
import {
  mapDeliveryRunRow,
  mapGoalRow,
  mapProjectRow,
  mapWorktreeRow,
  type DbHandle,
} from '../db/database.js';
import { createDecisionRecord } from '../orchestrator/decisions.js';
import type { PmoOrchestrator } from '../orchestrator/pmo.js';
import { archiveAndRemoveWorktree, getWorktreeDiff, isGitRepo } from '../workers/worktree.js';
import { scanDestructiveDbChanges } from './db-guard.js';

const execFileAsync = promisify(execFile);

function resolveAutoVerifyCommand(repoPath: string): string | null {
  if (!repoPath || !fs.existsSync(repoPath)) return null;
  const pkgPath = path.join(repoPath, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
        scripts?: Record<string, string>;
      };
      const runner = fs.existsSync(path.join(repoPath, 'pnpm-lock.yaml'))
        ? 'pnpm'
        : fs.existsSync(path.join(repoPath, 'yarn.lock'))
          ? 'yarn'
          : fs.existsSync(path.join(repoPath, 'bun.lockb'))
            ? 'bun'
            : 'npm';
      if (pkg.scripts?.build) return `${runner} run build`;
      if (pkg.scripts?.typecheck) return `${runner} run typecheck`;
    } catch {
      return null;
    }
  }
  if (fs.existsSync(path.join(repoPath, 'Cargo.toml'))) {
    return 'cargo check';
  }
  return null;
}

export interface TriggerDeliveryInput {
  projectId: string;
  goalId?: string | null;
  worktreeId?: string | null;
  diffOverride?: string;
  dryRun?: boolean;
}

export class DeliveryEngine {
  constructor(
    private readonly db: DbHandle,
    private readonly paths: DaemonPaths,
    private readonly pmo: PmoOrchestrator,
    private readonly broadcast: (event: ServerWsEvent) => void,
    private readonly onDecisionCreated?: (decision: Decision) => void
  ) {}

  listRuns(projectId: string): DeliveryRun[] {
    const rows = this.db
      .prepare('SELECT * FROM delivery_runs WHERE project_id = ? ORDER BY created_at DESC LIMIT 30')
      .all(projectId) as Record<string, unknown>[];
    return rows.map(mapDeliveryRunRow);
  }

  private getProjectOrThrow(projectId: string): Project {
    const row = this.db
      .prepare('SELECT * FROM projects WHERE id = ?')
      .get(projectId) as Record<string, unknown> | undefined;
    if (!row) throw new Error(`Project not found: ${projectId}`);
    return mapProjectRow(row);
  }

  private updateRun(
    runId: string,
    patch: {
      stage?: DeliveryStage;
      reviewRound?: number;
      prUrl?: string | null;
      findings?: DbGuardFinding[];
      reviewSummary?: string | null;
      smokeStatus?: string | null;
    }
  ): DeliveryRun {
    const prevRow = this.db
      .prepare('SELECT * FROM delivery_runs WHERE id = ?')
      .get(runId) as Record<string, unknown>;
    const prev = mapDeliveryRunRow(prevRow);
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE delivery_runs
         SET stage = ?, review_round = ?, pr_url = ?, findings = ?, review_summary = ?, smoke_status = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        patch.stage ?? prev.stage,
        patch.reviewRound ?? prev.reviewRound,
        patch.prUrl !== undefined ? patch.prUrl : prev.prUrl ?? null,
        JSON.stringify(patch.findings ?? prev.findings),
        patch.reviewSummary !== undefined ? patch.reviewSummary : prev.reviewSummary ?? null,
        patch.smokeStatus !== undefined ? patch.smokeStatus : prev.smokeStatus ?? null,
        now,
        runId
      );
    const updated = mapDeliveryRunRow(
      this.db.prepare('SELECT * FROM delivery_runs WHERE id = ?').get(runId) as Record<string, unknown>
    );
    this.broadcast({
      type: 'delivery:updated',
      payload: { projectId: updated.projectId, deliveryRun: updated },
    });
    return updated;
  }

  private async collectDiffText(
    project: Project,
    worktreeId?: string | null,
    diffOverride?: string
  ): Promise<{ diffText: string; worktreeBranch?: string }> {
    if (diffOverride !== undefined) {
      return { diffText: diffOverride };
    }
    if (worktreeId) {
      const wtRow = this.db
        .prepare('SELECT * FROM worktrees WHERE id = ?')
        .get(worktreeId) as Record<string, unknown> | undefined;
      if (wtRow) {
        const wt = mapWorktreeRow(wtRow);
        const diff = await getWorktreeDiff(wt);
        return { diffText: diff.diffText, worktreeBranch: wt.branchName };
      }
    }
    if (await isGitRepo(project.repoPath)) {
      try {
        const { stdout } = await execFileAsync('git', ['diff', 'HEAD'], {
          cwd: project.repoPath,
          maxBuffer: 5 * 1024 * 1024,
        });
        return { diffText: stdout };
      } catch {
        return { diffText: '' };
      }
    }
    return { diffText: '' };
  }

  private createReviewerSession(projectId: string, goalId?: string | null) {
    const id = `sess-rev-${randomUUID().slice(0, 8)}`;
    const now = Date.now();
    this.db
      .prepare(
        `INSERT INTO sessions (id, project_id, title, mode, role_id, goal_id, status, created_at, updated_at)
         VALUES (?, ?, '自动审查门禁', 'worker', 'role-reviewer', ?, 'idle', ?, ?)`
      )
      .run(id, projectId, goalId ?? null, now, now);
    return id;
  }

  async runPipeline(input: TriggerDeliveryInput): Promise<DeliveryRun> {
    const project = this.getProjectOrThrow(input.projectId);
    const maxRounds = Math.max(1, project.deliveryProfile.maxReviewRounds || 2);
    const runId = `deliv-${randomUUID().slice(0, 8)}`;
    const now = Date.now();

    this.db
      .prepare(
        `INSERT INTO delivery_runs (
          id, project_id, goal_id, worktree_id, stage, review_round, max_review_rounds,
          findings, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 'db_guard', 0, ?, '[]', ?, ?)`
      )
      .run(runId, project.id, input.goalId ?? null, input.worktreeId ?? null, maxRounds, now, now);

    const { diffText, worktreeBranch } = await this.collectDiffText(
      project,
      input.worktreeId,
      input.diffOverride
    );

    // 1. Destructive DB Migration Gate
    if (project.deliveryProfile.blockDestructiveDb) {
      const dbFindings = scanDestructiveDbChanges(diffText);
      if (dbFindings.length > 0) {
        const summaryLines = dbFindings
          .map((f) => `- ${f.rule}：\`${f.snippet}\`${f.file ? ` (${f.file})` : ''}`)
          .join('\n');
        createDecisionRecord(
          this.db,
          this.broadcast,
          {
            projectId: project.id,
            goalId: input.goalId,
            title: '拦截到破坏性数据库变更，需拍板放行',
            summary: `交付门禁扫描检测到 ${dbFindings.length} 处高风险数据库操作：\n${summaryLines}`,
            recommendation: 'opt-revise',
            options: [
              {
                id: 'opt-revise',
                label: '退回改用兼容增量迁移（推荐）',
                consequence: '保留历史列/表并分阶段下线，避免不可逆数据丢失。',
              },
              {
                id: 'opt-approve',
                label: '确认已备份，批准本次破坏性迁移',
                consequence: '放行该变更并继续推进上线流程。',
              },
            ],
            riskType: 'db_destructive',
            diffPreview: diffText.slice(0, 8000) || summaryLines,
          },
          this.onDecisionCreated
        );

        return this.updateRun(runId, {
          stage: 'blocked',
          findings: dbFindings,
          reviewSummary: '因检测到破坏性数据库变更，已自动拦截并推送拍板卡片。',
        });
      }
    }

    // 2. Red-Team Review Gate (<= maxRounds)
    let currentRun = this.updateRun(runId, { stage: 'review_gate', reviewRound: 1 });
    const roles = this.pmo.listRoles();
    const reviewer = roles.find((r) => r.slug === 'reviewer');

    if (reviewer) {
      const reviewSessionId = this.createReviewerSession(project.id, input.goalId);
      const sessRow = this.db
        .prepare('SELECT * FROM sessions WHERE id = ?')
        .get(reviewSessionId) as Record<string, unknown>;
      const sessionObj = {
        id: String(sessRow.id),
        projectId: String(sessRow.project_id),
        title: String(sessRow.title),
        mode: 'worker' as const,
        pmoRole: 'task_overview' as const,
        roleId: reviewer.id,
        goalId: input.goalId ?? null,
        externalSessionId: null,
        worktreeId: input.worktreeId ?? null,
        tokenUsed: 0,
        tokenBudget: 200_000,
        compactionCount: 0,
        status: 'idle' as const,
        archived: false,
        createdAt: Number(sessRow.created_at),
        updatedAt: Number(sessRow.updated_at),
      };

      let reviewPassed = false;
      let lastReviewText = '';

      for (let round = 1; round <= maxRounds; round++) {
        currentRun = this.updateRun(runId, { stage: 'review_gate', reviewRound: round });
        const reviewPrompt = [
          `请对项目「${project.name}」的本次变更做第 ${round}/${maxRounds} 轮红队审查。`,
          '只拦截算错钱、丢数据、越权、并发破坏等严重问题；若无阻断项，请明确写出「阻断项（0 条）」并准许合并。',
          '',
          diffText ? `变更 Diff（截断前 6000 字符）：\n${diffText.slice(0, 6000)}` : '（当前工作区暂无未提交代码 Diff，仅校验流程配置）',
        ].join('\n');

        const res = await this.pmo.dispatchRoleTask({
          session: sessionObj,
          project,
          role: reviewer,
          prompt: reviewPrompt,
          goalId: input.goalId,
          permissionPreset: 'read_only',
          useWorktree: false,
          streamToChat: false,
        });
        lastReviewText = res.finalText;

        const hasBlocker =
          /\[BLOCKER\]/i.test(lastReviewText) ||
          (/阻断项/.test(lastReviewText) && !/阻断项[：:\s]*（?\s*0/.test(lastReviewText) && !/无阻断/.test(lastReviewText));

        if (!hasBlocker) {
          reviewPassed = true;
          break;
        }
      }

      if (!reviewPassed) {
        createDecisionRecord(
          this.db,
          this.broadcast,
          {
            projectId: project.id,
            goalId: input.goalId,
            title: `审查官连续 ${maxRounds} 轮发现阻断项，请人类裁决`,
            summary: lastReviewText.slice(0, 900),
            recommendation: 'opt-revise',
            options: [
              {
                id: 'opt-revise',
                label: '退回修改后再试',
                consequence: '将目标重置为开发中，由专才修复审查发现的问题。',
              },
              {
                id: 'opt-approve',
                label: '评估风险可控，特批放行合并',
                consequence: '跳过阻断项并直接允许合入主干。',
              },
            ],
            riskType: 'review_limit',
            diffPreview: diffText.slice(0, 6000) || null,
          },
          this.onDecisionCreated
        );

        return this.updateRun(runId, {
          stage: 'blocked',
          reviewSummary: lastReviewText,
        });
      }

      currentRun = this.updateRun(runId, { reviewSummary: lastReviewText });
    }

    // 3. PR / Merge / Worktree Auto-Cleanup / Deploy / Smoke Verification
    let prUrl: string | null = null;
    if (!input.dryRun && project.deliveryProfile.autoCreatePr && worktreeBranch && input.worktreeId) {
      currentRun = this.updateRun(runId, { stage: 'pr_create' });
      try {
        const env = buildEnrichedEnv();
        await execFileAsync('git', ['push', '-u', 'origin', worktreeBranch], {
          cwd: project.repoPath,
          env,
          timeout: 20_000,
        });
        const { stdout: prOut } = await execFileAsync(
          'gh',
          ['pr', 'create', '--head', worktreeBranch, '--base', project.defaultBranch, '--fill'],
          { cwd: project.repoPath, env, timeout: 20_000 }
        );
        prUrl = prOut.trim().split('\n').pop() || null;

        if (project.deliveryProfile.autoMergeLowRisk && prUrl) {
          currentRun = this.updateRun(runId, { stage: 'merge', prUrl });
          await execFileAsync('gh', ['pr', 'merge', prUrl, '--squash', '--delete-branch'], {
            cwd: project.repoPath,
            env,
            timeout: 20_000,
          });
          if (project.deliveryProfile.autoCleanupWorktree) {
            await archiveAndRemoveWorktree({
              db: this.db,
              snapshotRoot: this.paths.snapshotRoot,
              worktreeId: input.worktreeId,
              repoPath: project.repoPath,
              deleteBranch: true,
              reason: 'pr_merged',
            });
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        currentRun = this.updateRun(runId, {
          smokeStatus: `GitHub PR 阶段跳过/未配置远端：${msg.slice(0, 120)}`,
        });
      }
    }

    const rawDeployCmd = project.deliveryProfile.deployCommand?.trim() || '';
    const resolvedDeployCmd =
      rawDeployCmd === '@auto' ? resolveAutoVerifyCommand(project.repoPath) || '' : rawDeployCmd;

    if (!input.dryRun && resolvedDeployCmd) {
      currentRun = this.updateRun(runId, { stage: 'deploy', prUrl });
      try {
        await execFileAsync('/bin/sh', ['-c', resolvedDeployCmd], {
          cwd: fs.existsSync(project.repoPath) ? project.repoPath : process.cwd(),
          env: buildEnrichedEnv(),
          timeout: 60_000,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return this.updateRun(runId, {
          stage: 'failed',
          smokeStatus: `自动构建校验未通过：${msg.slice(0, 180)}`,
        });
      }
    }

    let smokeStatus = currentRun.smokeStatus || '门禁审查通过';
    if (!input.dryRun && project.deliveryProfile.healthcheckUrl?.trim()) {
      currentRun = this.updateRun(runId, { stage: 'smoke_verify' });
      try {
        const res = await fetch(project.deliveryProfile.healthcheckUrl.trim(), {
          signal: AbortSignal.timeout(8000),
        });
        smokeStatus = res.ok
          ? `冒烟健康检查通过 (HTTP ${res.status})`
          : `冒烟检查返回异常状态 (HTTP ${res.status})`;
        if (!res.ok) {
          return this.updateRun(runId, { stage: 'failed', smokeStatus });
        }
      } catch (err) {
        return this.updateRun(runId, {
          stage: 'failed',
          smokeStatus: `冒烟探针请求失败：${err instanceof Error ? err.message : String(err)}`,
        });
      }
    }

    if (input.goalId) {
      const goalRow = this.db
        .prepare('SELECT * FROM goals WHERE id = ?')
        .get(input.goalId) as Record<string, unknown> | undefined;
      if (goalRow) {
        const goal = mapGoalRow(goalRow);
        const nextStatus = goal.acceptanceMode === 'ai_auto' ? 'done' : 'awaiting_acceptance';
        this.db
          .prepare('UPDATE goals SET status = ?, pr_url = ?, updated_at = ? WHERE id = ?')
          .run(nextStatus, prUrl ?? goal.prUrl ?? null, Date.now(), goal.id);
        this.broadcast({
          type: 'board:updated',
          payload: {
            projectId: project.id,
            goal: mapGoalRow(
              this.db.prepare('SELECT * FROM goals WHERE id = ?').get(goal.id) as Record<string, unknown>
            ),
          },
        });
      }
    }

    return this.updateRun(runId, {
      stage: 'done',
      prUrl,
      smokeStatus,
    });
  }
}
