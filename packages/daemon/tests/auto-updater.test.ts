import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { ServerWsEvent } from '@coveworker/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createDaemonRuntime } from '../src/api/server.js';
import type { DaemonPaths } from '../src/config.js';
import { AppAutoUpdater, parseGitHubRepoUrl } from '../src/updater/auto-updater.js';

const execFileAsync = promisify(execFile);
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function git(cwd: string, args: string[]): Promise<string> {
  const res = await execFileAsync('git', args, { cwd });
  return res.stdout.trim();
}

async function setupTempGitRemotes() {
  const root = makeTempDir('cove-updater-');
  const bareDir = path.join(root, 'remote.git');
  const publisherDir = path.join(root, 'publisher');
  const localDir = path.join(root, 'local');

  fs.mkdirSync(bareDir, { recursive: true });
  await execFileAsync('git', ['init', '--bare', '-b', 'main', bareDir]);

  await execFileAsync('git', ['clone', bareDir, publisherDir]);
  await git(publisherDir, ['config', 'user.email', 'publisher@covestack.local']);
  await git(publisherDir, ['config', 'user.name', 'Publisher']);
  fs.writeFileSync(
    path.join(publisherDir, 'package.json'),
    JSON.stringify({ name: 'covestack-test', version: '0.1.0' }, null, 2),
    'utf8'
  );
  fs.writeFileSync(path.join(publisherDir, 'app.txt'), 'v1\n', 'utf8');
  await git(publisherDir, ['add', '.']);
  await git(publisherDir, ['commit', '-m', 'chore: initial commit']);
  await git(publisherDir, ['push', '-u', 'origin', 'main']);

  await execFileAsync('git', ['clone', bareDir, localDir]);
  await git(localDir, ['config', 'user.email', 'local@covestack.local']);
  await git(localDir, ['config', 'user.name', 'Local']);

  return { root, bareDir, publisherDir, localDir };
}

afterAll(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('AppAutoUpdater', () => {
  it('parses GitHub HTTPS, SSH, and ssh:// remote URLs', () => {
    expect(parseGitHubRepoUrl('https://github.com/zzjianTHU/covestack.git')).toEqual({
      slug: 'zzjianTHU/covestack',
      repoUrl: 'https://github.com/zzjianTHU/covestack',
    });
    expect(parseGitHubRepoUrl('git@github.com:zzjianTHU/covestack.git')).toEqual({
      slug: 'zzjianTHU/covestack',
      repoUrl: 'https://github.com/zzjianTHU/covestack',
    });
    expect(parseGitHubRepoUrl('ssh://git@github.com/zzjianTHU/covestack')).toEqual({
      slug: 'zzjianTHU/covestack',
      repoUrl: 'https://github.com/zzjianTHU/covestack',
    });
    expect(parseGitHubRepoUrl('https://gitlab.com/org/repo.git')).toBeNull();
  });

  it('detects remote commits, blocks un-stashed dirty pulls, and applies updates with autoStash', async () => {
    const { root, publisherDir, localDir } = await setupTempGitRemotes();
    const events: ServerWsEvent[] = [];
    let restartCtx: { repoDir: string; dataDir: string } | null = null;

    const updater = new AppAutoUpdater({
      dataDir: path.join(root, 'data'),
      repoDir: localDir,
      skipAutoStart: true,
      skipBuild: true,
      broadcast: (ev) => events.push(ev),
      restartHandler: (ctx) => {
        restartCtx = ctx;
      },
    });

    const initialState = await updater.checkForUpdates();
    expect(initialState.supported).toBe(true);
    expect(initialState.phase).toBe('up_to_date');
    expect(initialState.hasUpdate).toBe(false);
    expect(initialState.behindCount).toBe(0);
    expect(initialState.currentVersion).toBe('0.1.0');

    // Push 2 commits upstream, modifying package.json and src-tauri/
    fs.writeFileSync(
      path.join(publisherDir, 'package.json'),
      JSON.stringify({ name: 'covestack-test', version: '0.2.0' }, null, 2),
      'utf8'
    );
    await git(publisherDir, ['add', 'package.json']);
    await git(publisherDir, ['commit', '-m', 'chore: bump version to 0.2.0']);

    fs.mkdirSync(path.join(publisherDir, 'src-tauri'), { recursive: true });
    fs.writeFileSync(path.join(publisherDir, 'src-tauri', 'dummy.txt'), 'desktop\n', 'utf8');
    await git(publisherDir, ['add', 'src-tauri/dummy.txt']);
    await git(publisherDir, ['commit', '-m', 'feat(desktop): tweak window config']);
    await git(publisherDir, ['push', 'origin', 'main']);

    const remoteHead = await git(publisherDir, ['rev-parse', 'HEAD']);
    const beforeLocalHead = await git(localDir, ['rev-parse', 'HEAD']);

    const checked = await updater.checkForUpdates();
    expect(checked.phase).toBe('available');
    expect(checked.hasUpdate).toBe(true);
    expect(checked.behindCount).toBe(2);
    expect(checked.pendingCommits).toHaveLength(2);
    expect(checked.pendingCommits[0]?.subject).toBe('feat(desktop): tweak window config');
    expect(checked.needsInstall).toBe(true);
    expect(checked.needsDesktopRebuild).toBe(true);

    // Dirty tracked file in local working tree without autoStash should fail cleanly
    fs.writeFileSync(path.join(localDir, 'app.txt'), 'v1-local-edit\n', 'utf8');
    const failedDirty = await updater.applyUpdate({ autoStash: false });
    expect(failedDirty.phase).toBe('error');
    expect(failedDirty.lastError).toContain('未提交改动');
    expect(await git(localDir, ['rev-parse', 'HEAD'])).toBe(beforeLocalHead);

    // Retry with autoStash: true -> should stash, ff-only pull, trigger restart, and pop stash
    const applied = await updater.applyUpdate({ autoStash: true });
    expect(applied.phase).toBe('restarting');
    expect(applied.restartRequired).toBe(true);
    expect(applied.hasUpdate).toBe(false);
    expect(applied.behindCount).toBe(0);
    expect(applied.localCommit).toBe(remoteHead);
    expect(applied.currentVersion).toBe('0.2.0');
    expect(applied.stashRef).toBeNull();
    expect(fs.readFileSync(path.join(localDir, 'app.txt'), 'utf8')).toBe('v1-local-edit\n');
    expect(events.some((e) => e.type === 'system:update')).toBe(true);

    // Wait for scheduled restartHandler (600ms)
    await new Promise((r) => setTimeout(r, 750));
    expect(restartCtx).toEqual({
      repoDir: localDir,
      dataDir: path.join(root, 'data'),
    });
  });

  it('exposes /api/system/update endpoints and broadcasts system:update via WebSocket', async () => {
    const { root, publisherDir, localDir } = await setupTempGitRemotes();
    const dataDir = path.join(root, 'daemon-data');
    fs.mkdirSync(dataDir, { recursive: true });

    const paths: DaemonPaths = {
      port: 0,
      dataDir,
      dbPath: path.join(dataDir, 'test.db'),
      worktreeRoot: path.join(dataDir, 'worktrees'),
      snapshotRoot: path.join(dataDir, 'snapshots'),
      mcpConfigRoot: path.join(dataDir, 'mcp-configs'),
      stallThresholdMs: 300_000,
      heartbeatIntervalMs: 60_000,
    };

    const runtime = createDaemonRuntime({
      paths,
      defaultRepoPath: localDir,
      skipInitialHealthCheck: true,
      seedDemoData: false,
      disableAutoResume: true,
      appRepoDir: localDir,
      disableAutoUpdateCheck: true,
      autoUpdateSkipBuild: true,
    });

    await new Promise<void>((resolve) => {
      runtime.server.listen(0, '127.0.0.1', () => resolve());
    });

    const addr = runtime.server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const wsUpdates: ServerWsEvent[] = [];

    try {
      await new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('error', reject);
      });
      ws.on('message', (raw) => {
        const parsed = JSON.parse(String(raw)) as ServerWsEvent;
        if (parsed.type === 'system:update') wsUpdates.push(parsed);
      });

      const getRes = await fetch(`${baseUrl}/api/system/update`);
      expect(getRes.status).toBe(200);
      const initial = (await getRes.json()) as { supported: boolean; branch: string };
      expect(initial.supported).toBe(true);
      expect(initial.branch).toBe('main');

      // Invalid interval (< 30_000) returns 400
      const badCfgRes = await fetch(`${baseUrl}/api/system/update/config`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ checkIntervalMs: 1000 }),
      });
      expect(badCfgRes.status).toBe(400);

      // Valid config patch updates state
      const cfgRes = await fetch(`${baseUrl}/api/system/update/config`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ autoCheckEnabled: false, checkIntervalMs: 60_000 }),
      });
      expect(cfgRes.status).toBe(200);
      const cfgBody = (await cfgRes.json()) as {
        autoCheckEnabled: boolean;
        checkIntervalMs: number;
      };
      expect(cfgBody.autoCheckEnabled).toBe(false);
      expect(cfgBody.checkIntervalMs).toBe(60_000);

      // Push upstream commit and check via HTTP
      fs.writeFileSync(path.join(publisherDir, 'app.txt'), 'v2\n', 'utf8');
      await git(publisherDir, ['add', 'app.txt']);
      await git(publisherDir, ['commit', '-m', 'feat: update app to v2']);
      await git(publisherDir, ['push', 'origin', 'main']);

      const checkRes = await fetch(`${baseUrl}/api/system/update/check`, { method: 'POST' });
      expect(checkRes.status).toBe(200);
      const checked = (await checkRes.json()) as {
        phase: string;
        hasUpdate: boolean;
        behindCount: number;
      };
      expect(checked.phase).toBe('available');
      expect(checked.hasUpdate).toBe(true);
      expect(checked.behindCount).toBe(1);

      // Apply update synchronously with wait=true
      const applyRes = await fetch(`${baseUrl}/api/system/update/apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ wait: true }),
      });
      expect(applyRes.status).toBe(200);
      const applied = (await applyRes.json()) as {
        phase: string;
        hasUpdate: boolean;
        behindCount: number;
      };
      expect(applied.phase).toBe('updated');
      expect(applied.hasUpdate).toBe(false);
      expect(applied.behindCount).toBe(0);
      expect(fs.readFileSync(path.join(localDir, 'app.txt'), 'utf8')).toBe('v2\n');
      expect(wsUpdates.length).toBeGreaterThanOrEqual(2);
    } finally {
      ws.close();
      await runtime.close();
    }
  });
});
