import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Project, Role, ServerWsEvent } from '@coveworker/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { createDaemonRuntime } from '../src/api/server.js';
import type { DaemonPaths } from '../src/config.js';
import { createDatabase, mapGoalRow, mapRoleRow } from '../src/db/database.js';
import { seedDatabase } from '../src/db/seed.js';
import {
  collectDeliveryDiagnostics,
  detectGhCliStatus,
  normalizeGithubRepoSlug,
  type DeliveryCommandRunner,
} from '../src/delivery/diagnostics.js';
import { DeliveryEngine } from '../src/delivery/engine.js';
import type { PmoOrchestrator } from '../src/orchestrator/pmo.js';
import { createWorktree } from '../src/workers/worktree.js';

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function initGitRepo(repoDir: string, remoteUrl?: string): Promise<void> {
  fs.mkdirSync(repoDir, { recursive: true });
  await execFileAsync('git', ['init', '-b', 'main'], { cwd: repoDir });
  await execFileAsync('git', ['config', 'user.email', 'test@coveworker.local'], { cwd: repoDir });
  await execFileAsync('git', ['config', 'user.name', 'Cove Test'], { cwd: repoDir });
  fs.writeFileSync(path.join(repoDir, 'README.md'), '# init\n', 'utf8');
  await execFileAsync('git', ['add', '.'], { cwd: repoDir });
  await execFileAsync('git', ['commit', '-m', 'init'], { cwd: repoDir });
  if (remoteUrl) {
    await execFileAsync('git', ['remote', 'add', 'origin', remoteUrl], { cwd: repoDir });
  }
}

function makePaths(root: string): DaemonPaths {
  return {
    port: 0,
    dataDir: root,
    dbPath: path.join(root, 'test.db'),
    worktreeRoot: path.join(root, 'worktrees'),
    snapshotRoot: path.join(root, 'snapshots'),
    mcpConfigRoot: path.join(root, 'mcp-configs'),
    stallThresholdMs: 30_000,
    heartbeatIntervalMs: 5_000,
  };
}

function makeFakePmo(
  reviewerRole: Role,
  dispatchResult: () => { status: 'completed' | 'failed'; finalText: string; error?: string }
): PmoOrchestrator {
  return {
    listRoles: () => [reviewerRole],
    dispatchRoleTask: async () => {
      const r = dispatchResult();
      return {
        run: {
          id: 'run-rev-1',
          sessionId: 'sess-rev-1',
          projectId: 'proj-coveworker',
          roleId: reviewerRole.id,
          workerNodeId: 'local',
          engineId: 'mock',
          status: r.status,
          startedAt: Date.now(),
          lastHeartbeatAt: Date.now(),
          finishedAt: Date.now(),
          tokenInput: 10,
          tokenOutput: 10,
          error: r.error ?? null,
        },
        finalText: r.finalText,
        handoffSummary: r.finalText,
        trace: { durationMs: 10, steps: [], artifactIds: [] },
      };
    },
  } as unknown as PmoOrchestrator;
}

afterAll(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Delivery Diagnostics & Engine', () => {
  it('normalizes GitHub owner/repo slugs and URLs', () => {
    expect(normalizeGithubRepoSlug('zzjianTHU/covestack')).toBe('zzjianTHU/covestack');
    expect(normalizeGithubRepoSlug('https://github.com/zzjianTHU/covestack.git')).toBe(
      'zzjianTHU/covestack'
    );
    expect(normalizeGithubRepoSlug('git@github.com:zzjianTHU/covestack.git')).toBe(
      'zzjianTHU/covestack'
    );
    expect(normalizeGithubRepoSlug('  /zzjianTHU/covestack/  ')).toBe('zzjianTHU/covestack');
    expect(normalizeGithubRepoSlug('')).toBeNull();
    expect(normalizeGithubRepoSlug('not-a-repo')).toBeNull();
  });

  it('distinguishes not_installed, unauthenticated, timeout error, and authed gh CLI states', async () => {
    const notInstalledRunner: DeliveryCommandRunner = async () => {
      const err = new Error('spawn gh ENOENT') as Error & { code: string };
      err.code = 'ENOENT';
      throw err;
    };
    expect(await detectGhCliStatus(notInstalledRunner)).toMatchObject({
      ghCliInstalled: false,
      ghCliAuthed: false,
      ghCliStatus: 'not_installed',
    });

    const unauthRunner: DeliveryCommandRunner = async (_cmd, args) => {
      if (args[0] === '--version') return { stdout: 'gh version 2.60.0', stderr: '' };
      const err = new Error('Command failed') as Error & { stderr: string };
      err.stderr = 'You are not logged into any GitHub hosts. To log in, run: gh auth login';
      throw err;
    };
    expect(await detectGhCliStatus(unauthRunner)).toMatchObject({
      ghCliInstalled: true,
      ghCliAuthed: false,
      ghCliStatus: 'unauthenticated',
    });

    const timeoutRunner: DeliveryCommandRunner = async (_cmd, args) => {
      if (args[0] === '--version') return { stdout: 'gh version 2.60.0', stderr: '' };
      const err = new Error('Command timed out') as Error & { killed: boolean };
      err.killed = true;
      throw err;
    };
    expect(await detectGhCliStatus(timeoutRunner)).toMatchObject({
      ghCliInstalled: true,
      ghCliAuthed: false,
      ghCliStatus: 'error',
    });

    const authedRunner: DeliveryCommandRunner = async (_cmd, args) => {
      if (args[0] === '--version') return { stdout: 'gh version 2.60.0', stderr: '' };
      return {
        stdout: '',
        stderr: 'github.com\n  ✓ Logged in to github.com account zzjianTHU (keyring)\n',
      };
    };
    expect(await detectGhCliStatus(authedRunner)).toEqual({
      ghCliInstalled: true,
      ghCliAuthed: true,
      ghCliStatus: 'authed',
      ghCliMessage: 'gh 已登录授权 (zzjianTHU)',
    });
  });

  it('collects repo existence, git remote, and GitHub repo mismatch diagnostics', async () => {
    const tmp = makeTempDir('cove-diag-');
    const missingDir = path.join(tmp, 'does-not-exist');
    const plainDir = path.join(tmp, 'plain-dir');
    const gitDir = path.join(tmp, 'git-repo');
    fs.mkdirSync(plainDir, { recursive: true });
    await initGitRepo(gitDir, 'https://github.com/zzjianTHU/covestack.git');

    const okRunner: DeliveryCommandRunner = async (_cmd, args) => {
      if (args[0] === '--version') return { stdout: 'gh version 2.60.0', stderr: '' };
      return { stdout: 'Logged in to github.com as zzjianTHU', stderr: '' };
    };

    const baseProject = (repoPath: string, githubRepo?: string): Project => ({
      id: 'proj-1',
      name: 'Test Project',
      repoPath,
      defaultBranch: 'main',
      firstPrinciples: '',
      deliveryProfile: {
        githubRepo,
        autoCreatePr: true,
        maxReviewRounds: 2,
        autoMergeLowRisk: true,
        autoCleanupWorktree: true,
        blockDestructiveDb: true,
      },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });

    const missingDiag = await collectDeliveryDiagnostics(baseProject(missingDir), {
      commandRunner: okRunner,
    });
    expect(missingDiag.repoExists).toBe(false);
    expect(missingDiag.isGitRepo).toBe(false);

    const plainDiag = await collectDeliveryDiagnostics(baseProject(plainDir), {
      commandRunner: okRunner,
    });
    expect(plainDiag.repoExists).toBe(true);
    expect(plainDiag.isGitRepo).toBe(false);

    const mismatchDiag = await collectDeliveryDiagnostics(
      baseProject(gitDir, 'other-org/other-repo'),
      { commandRunner: okRunner }
    );
    expect(mismatchDiag.isGitRepo).toBe(true);
    expect(mismatchDiag.currentBranch).toBe('main');
    expect(mismatchDiag.remoteName).toBe('origin');
    expect(mismatchDiag.detectedGithubRepo).toBe('zzjianTHU/covestack');
    expect(mismatchDiag.githubRepoMismatch).toBe(true);
    expect(mismatchDiag.ghCliAuthed).toBe(true);
  });

  it('scans untracked SQL files in non-worktree repos and does not mutate goal status on dryRun', async () => {
    const tmp = makeTempDir('cove-deliv-dry-');
    const repoDir = path.join(tmp, 'repo');
    await initGitRepo(repoDir);

    const db = createDatabase(':memory:');
    seedDatabase(db, { defaultRepoPath: repoDir, seedDemoData: true });
    const reviewer = mapRoleRow(
      db.prepare('SELECT * FROM roles WHERE slug = ?').get('reviewer') as Record<string, unknown>
    );
    const events: ServerWsEvent[] = [];
    const engine = new DeliveryEngine(
      db,
      makePaths(tmp),
      makeFakePmo(reviewer, () => ({
        status: 'completed',
        finalText: '阻断项（0 条）：无严重问题。',
      })),
      (ev) => events.push(ev)
    );

    // Untracked destructive SQL file must be caught on non-worktree workspace scan
    fs.writeFileSync(path.join(repoDir, 'drop_old.sql'), 'DROP TABLE legacy_orders;\n', 'utf8');
    const blocked = await engine.runPipeline({
      projectId: 'proj-coveworker',
      goalId: 'goal-cli-bridge',
      dryRun: true,
    });
    expect(blocked.stage).toBe('blocked');
    expect(blocked.findings.length).toBe(1);
    expect(events.some((e) => e.type === 'delivery:updated')).toBe(true);

    // Remove destructive file -> dryRun on another goal passes and does NOT mutate goal status
    fs.unlinkSync(path.join(repoDir, 'drop_old.sql'));
    const beforeGoal = mapGoalRow(
      db.prepare('SELECT * FROM goals WHERE id = ?').get('goal-quota-fallback') as Record<string, unknown>
    );
    expect(beforeGoal.status).toBe('awaiting_acceptance');

    const dryOk = await engine.runPipeline({
      projectId: 'proj-coveworker',
      goalId: 'goal-quota-fallback',
      dryRun: true,
    });
    expect(dryOk.stage).toBe('done');

    const afterGoal = mapGoalRow(
      db.prepare('SELECT * FROM goals WHERE id = ?').get('goal-quota-fallback') as Record<string, unknown>
    );
    expect(afterGoal.status).toBe('awaiting_acceptance');
    db.close();
  });

  it('fails delivery run when reviewer returns an empty reply or runtime failure', async () => {
    const tmp = makeTempDir('cove-deliv-revfail-');
    const repoDir = path.join(tmp, 'repo');
    await initGitRepo(repoDir);

    const db = createDatabase(':memory:');
    seedDatabase(db, { defaultRepoPath: repoDir, seedDemoData: true });
    const reviewer = mapRoleRow(
      db.prepare('SELECT * FROM roles WHERE slug = ?').get('reviewer') as Record<string, unknown>
    );
    const engine = new DeliveryEngine(
      db,
      makePaths(tmp),
      makeFakePmo(reviewer, () => ({
        status: 'failed',
        finalText: '',
        error: 'CLI crashed',
      })),
      () => {}
    );

    const run = await engine.runPipeline({
      projectId: 'proj-coveworker',
      dryRun: true,
    });
    expect(run.stage).toBe('failed');
    expect(run.smokeStatus).toContain('红队审查执行异常');
    db.close();
  });

  it('auto-commits dirty worktree, passes --repo on PR create/merge, and aborts deploy when PR fails', async () => {
    const tmp = makeTempDir('cove-deliv-live-');
    const repoDir = path.join(tmp, 'repo');
    await initGitRepo(repoDir, 'https://github.com/zzjianTHU/covestack.git');
    const paths = makePaths(tmp);

    const db = createDatabase(':memory:');
    seedDatabase(db, { defaultRepoPath: repoDir, seedDemoData: true });
    db.prepare('UPDATE projects SET delivery_profile = ? WHERE id = ?').run(
      JSON.stringify({
        githubRepo: 'zzjianTHU/covestack',
        autoCreatePr: true,
        maxReviewRounds: 2,
        autoMergeLowRisk: true,
        autoCleanupWorktree: true,
        blockDestructiveDb: true,
        deployCommand: 'echo DEPLOYED',
      }),
      'proj-coveworker'
    );

    const reviewer = mapRoleRow(
      db.prepare('SELECT * FROM roles WHERE slug = ?').get('reviewer') as Record<string, unknown>
    );
    const wt = await createWorktree({
      db,
      worktreeRoot: paths.worktreeRoot,
      projectId: 'proj-coveworker',
      repoPath: repoDir,
      goalId: 'goal-cli-bridge',
    });
    // Leave an uncommitted file inside the worktree
    fs.writeFileSync(path.join(wt.path, 'feature.ts'), 'export const ok = true;\n', 'utf8');

    const commands: Array<{ cmd: string; args: string[] }> = [];
    const liveRunner: DeliveryCommandRunner = async (cmd, args, opts) => {
      commands.push({ cmd, args });
      if (cmd === 'git' && args[0] === 'rev-list') {
        return execFileAsync(cmd, args, { cwd: opts.cwd, env: opts.env });
      }
      if (cmd === 'git' && args[0] === 'push') {
        return { stdout: '', stderr: '' };
      }
      if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'create') {
        return { stdout: 'https://github.com/zzjianTHU/covestack/pull/42\n', stderr: '' };
      }
      if (cmd === 'gh' && args[0] === 'pr' && args[1] === 'merge') {
        return { stdout: 'Merged', stderr: '' };
      }
      return { stdout: 'ok', stderr: '' };
    };

    const liveEngine = new DeliveryEngine(
      db,
      paths,
      makeFakePmo(reviewer, () => ({
        status: 'completed',
        finalText: '阻断项（0 条）：准许合并。',
      })),
      () => {},
      undefined,
      liveRunner
    );

    const liveRun = await liveEngine.runPipeline({
      projectId: 'proj-coveworker',
      goalId: 'goal-cli-bridge',
      worktreeId: wt.id,
      dryRun: false,
    });
    expect(liveRun.stage).toBe('done');
    expect(liveRun.prUrl).toBe('https://github.com/zzjianTHU/covestack/pull/42');

    const prCreateCall = commands.find((c) => c.cmd === 'gh' && c.args[1] === 'create');
    expect(prCreateCall?.args).toContain('--repo');
    expect(prCreateCall?.args).toContain('zzjianTHU/covestack');

    const prMergeCall = commands.find((c) => c.cmd === 'gh' && c.args[1] === 'merge');
    expect(prMergeCall?.args).toContain('--repo');
    expect(prMergeCall?.args).toContain('zzjianTHU/covestack');

    const deployCall = commands.find((c) => c.cmd === '/bin/sh');
    expect(deployCall).toBeTruthy();

    const updatedGoal = mapGoalRow(
      db.prepare('SELECT * FROM goals WHERE id = ?').get('goal-cli-bridge') as Record<string, unknown>
    );
    expect(updatedGoal.status).toBe('done');
    expect(updatedGoal.prUrl).toBe('https://github.com/zzjianTHU/covestack/pull/42');

    // Now verify PR push failure stops pipeline BEFORE deploy and does NOT mark goal done
    const wt2 = await createWorktree({
      db,
      worktreeRoot: paths.worktreeRoot,
      projectId: 'proj-coveworker',
      repoPath: repoDir,
      goalId: 'goal-badge-ux',
    });
    fs.writeFileSync(path.join(wt2.path, 'ui.ts'), 'export const x = 1;\n', 'utf8');

    const failingCommands: Array<{ cmd: string; args: string[] }> = [];
    const failPushRunner: DeliveryCommandRunner = async (cmd, args, opts) => {
      failingCommands.push({ cmd, args });
      if (cmd === 'git' && args[0] === 'rev-list') {
        return execFileAsync(cmd, args, { cwd: opts.cwd, env: opts.env });
      }
      if (cmd === 'git' && args[0] === 'push') {
        throw new Error('fatal: could not read Username');
      }
      return { stdout: '', stderr: '' };
    };

    const failEngine = new DeliveryEngine(
      db,
      paths,
      makeFakePmo(reviewer, () => ({
        status: 'completed',
        finalText: '阻断项（0 条）：准许合并。',
      })),
      () => {},
      undefined,
      failPushRunner
    );

    const failedRun = await failEngine.runPipeline({
      projectId: 'proj-coveworker',
      goalId: 'goal-badge-ux',
      worktreeId: wt2.id,
      dryRun: false,
    });
    expect(failedRun.stage).toBe('failed');
    expect(failedRun.smokeStatus).toContain('GitHub PR/合并阶段失败');
    expect(failingCommands.some((c) => c.cmd === '/bin/sh')).toBe(false);

    const untouchedGoal = mapGoalRow(
      db.prepare('SELECT * FROM goals WHERE id = ?').get('goal-badge-ux') as Record<string, unknown>
    );
    expect(untouchedGoal.status).toBe('needs_decision');
    db.close();
  });

  it('normalizes githubRepo via PATCH /api/projects/:id/delivery-profile and returns extended diagnostics', async () => {
    const tmp = makeTempDir('cove-deliv-api-');
    const repoDir = path.join(tmp, 'repo');
    await initGitRepo(repoDir, 'git@github.com:zzjianTHU/covestack.git');
    const paths = makePaths(tmp);

    const runtime = createDaemonRuntime({
      paths,
      defaultRepoPath: repoDir,
      seedDemoData: true,
    });
    await new Promise<void>((resolve) => runtime.server.listen(0, '127.0.0.1', resolve));
    const addr = runtime.server.address() as { port: number };
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      const patchRes = await fetch(`${base}/api/projects/proj-coveworker/delivery-profile`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          githubRepo: ' https://github.com/zzjianTHU/covestack.git ',
          deployCommand: '  npm run build  ',
        }),
      });
      expect(patchRes.status).toBe(200);
      const patched = (await patchRes.json()) as Project;
      expect(patched.deliveryProfile.githubRepo).toBe('zzjianTHU/covestack');
      expect(patched.deliveryProfile.deployCommand).toBe('npm run build');

      const getRes = await fetch(`${base}/api/projects/proj-coveworker/delivery-profile`);
      expect(getRes.status).toBe(200);
      const body = (await getRes.json()) as {
        profile: Project['deliveryProfile'];
        diagnostics: {
          projectName: string;
          repoPath: string;
          repoExists: boolean;
          isGitRepo: boolean;
          currentBranch: string | null;
          remoteName: string | null;
          detectedGithubRepo: string | null;
          githubRepoMismatch: boolean;
          ghCliStatus: string;
          ghCliMessage: string;
        };
      };
      expect(body.profile.githubRepo).toBe('zzjianTHU/covestack');
      expect(body.diagnostics.projectName).toBe('CoveWorker 主仓');
      expect(body.diagnostics.repoPath).toBe(repoDir);
      expect(body.diagnostics.repoExists).toBe(true);
      expect(body.diagnostics.isGitRepo).toBe(true);
      expect(body.diagnostics.currentBranch).toBe('main');
      expect(body.diagnostics.remoteName).toBe('origin');
      expect(body.diagnostics.detectedGithubRepo).toBe('zzjianTHU/covestack');
      expect(body.diagnostics.githubRepoMismatch).toBe(false);
      expect(['authed', 'unauthenticated', 'not_installed', 'error']).toContain(
        body.diagnostics.ghCliStatus
      );
      expect(body.diagnostics.ghCliMessage.length).toBeGreaterThan(0);
    } finally {
      await runtime.close();
    }
  });
});
