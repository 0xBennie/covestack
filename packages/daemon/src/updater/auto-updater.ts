import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  AppUpdateCommit,
  AppUpdateState,
  AppUpdateStep,
  ServerWsEvent,
} from '@coveworker/shared';
import { buildEnrichedEnv } from '../config.js';

export type UpdateCommandRunner = (
  cmd: string,
  args: string[],
  opts: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number }
) => Promise<{ stdout: string; stderr: string }>;

export interface AppAutoUpdaterOptions {
  dataDir: string;
  repoDir?: string | null;
  checkIntervalMs?: number;
  initialCheckDelayMs?: number;
  autoCheckEnabled?: boolean;
  broadcast?: (event: ServerWsEvent) => void;
  commandRunner?: UpdateCommandRunner;
  restartHandler?: (ctx: { repoDir: string; dataDir: string }) => Promise<void> | void;
  skipAutoStart?: boolean;
  skipBuild?: boolean;
}

const DEFAULT_CHECK_INTERVAL_MS = 300_000;
const MIN_CHECK_INTERVAL_MS = 30_000;
const DEFAULT_INITIAL_DELAY_MS = 8_000;

export function parseGitHubRepoUrl(
  remoteUrl: string
): { slug: string; repoUrl: string } | null {
  const trimmed = remoteUrl.trim();
  if (!trimmed) return null;

  // https://github.com/owner/repo(.git)
  const httpsMatch = trimmed.match(
    /^https?:\/\/(?:[^@]+@)?github\.com\/([^/\s]+)\/([^/\s#?]+?)(?:\.git)?\/?$/i
  );
  if (httpsMatch) {
    const slug = `${httpsMatch[1]}/${httpsMatch[2]}`;
    return { slug, repoUrl: `https://github.com/${slug}` };
  }

  // git@github.com:owner/repo(.git)
  const scpMatch = trimmed.match(
    /^git@github\.com:([^/\s]+)\/([^/\s#?]+?)(?:\.git)?\/?$/i
  );
  if (scpMatch) {
    const slug = `${scpMatch[1]}/${scpMatch[2]}`;
    return { slug, repoUrl: `https://github.com/${slug}` };
  }

  // ssh://git@github.com/owner/repo(.git)
  const sshMatch = trimmed.match(
    /^ssh:\/\/(?:[^@]+@)?github\.com\/([^/\s]+)\/([^/\s#?]+?)(?:\.git)?\/?$/i
  );
  if (sshMatch) {
    const slug = `${sshMatch[1]}/${sshMatch[2]}`;
    return { slug, repoUrl: `https://github.com/${slug}` };
  }

  return null;
}

function hasGitAndRepoMarkers(dir: string, requirePackageMarkers: boolean): boolean {
  try {
    if (!fs.existsSync(path.join(dir, '.git'))) return false;
    if (!requirePackageMarkers) return true;
    return (
      fs.existsSync(path.join(dir, 'package.json')) &&
      fs.existsSync(path.join(dir, 'packages', 'daemon'))
    );
  } catch {
    return false;
  }
}

export function resolveAppRepoDir(explicitDir?: string | null): string | null {
  if (explicitDir) {
    const resolved = path.resolve(explicitDir);
    if (hasGitAndRepoMarkers(resolved, false)) return resolved;
    return null;
  }

  const envDir = process.env.COVE_APP_REPO_DIR?.trim();
  if (envDir) {
    const resolved = path.resolve(envDir);
    if (hasGitAndRepoMarkers(resolved, false)) return resolved;
  }

  try {
    let cur = path.dirname(fileURLToPath(import.meta.url));
    for (let i = 0; i < 6; i += 1) {
      if (hasGitAndRepoMarkers(cur, true)) return cur;
      const parent = path.dirname(cur);
      if (parent === cur) break;
      cur = parent;
    }
  } catch {
    // ignore module path lookup failure
  }

  const cwd = process.cwd();
  if (hasGitAndRepoMarkers(cwd, true)) return cwd;
  return null;
}

export function spawnDetachedDaemonRestart(opts: {
  oldPid: number;
  repoDir: string;
  dataDir: string;
  env?: NodeJS.ProcessEnv;
}): void {
  const entryPath = path.join(opts.repoDir, 'packages', 'daemon', 'dist', 'index.js');
  const logPath = path.join(opts.dataDir, 'daemon.log');
  const script = `
const { spawn } = require('node:child_process');
const fs = require('node:fs');

const oldPid = ${Math.trunc(opts.oldPid)};
const entryPath = ${JSON.stringify(entryPath)};
const repoDir = ${JSON.stringify(opts.repoDir)};
const logPath = ${JSON.stringify(logPath)};

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code !== 'ESRCH';
  }
}

const deadline = Date.now() + 15000;
function waitAndSpawn() {
  if (isAlive(oldPid) && Date.now() < deadline) {
    setTimeout(waitAndSpawn, 150);
    return;
  }
  setTimeout(() => {
    let fd = 'ignore';
    try {
      fd = fs.openSync(logPath, 'a');
    } catch {
      fd = 'ignore';
    }
    const child = spawn(process.execPath, [entryPath], {
      cwd: repoDir,
      env: process.env,
      detached: true,
      stdio: ['ignore', fd, fd],
    });
    child.unref();
    process.exit(0);
  }, 300);
}

waitAndSpawn();
`;

  const helper = spawn(process.execPath, ['-e', script], {
    cwd: opts.repoDir,
    env: opts.env || process.env,
    detached: true,
    stdio: 'ignore',
  });
  helper.unref();
}

function tailOutput(text: string, maxLines = 35, maxChars = 4000): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const lines = trimmed.split(/\r?\n/);
  const sliced = lines.slice(-maxLines).join('\n');
  if (sliced.length <= maxChars) return sliced;
  return sliced.slice(-maxChars);
}

function formatCommandError(err: unknown): { message: string; outputTail: string | null } {
  if (err && typeof err === 'object') {
    const rec = err as {
      message?: string;
      stdout?: string;
      stderr?: string;
      killed?: boolean;
      signal?: string;
    };
    const combined = [rec.stdout || '', rec.stderr || ''].filter(Boolean).join('\n');
    const tail = tailOutput(combined);
    if (rec.killed) {
      return {
        message: `命令执行超时 (${rec.signal || 'SIGTERM'})`,
        outputTail: tail,
      };
    }
    const firstStderrLine = (rec.stderr || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean);
    return {
      message: firstStderrLine || rec.message || '命令执行失败',
      outputTail: tail,
    };
  }
  return { message: String(err), outputTail: null };
}

function defaultCommandRunner(
  cmd: string,
  args: string[],
  opts: { cwd: string; env: NodeJS.ProcessEnv; timeoutMs: number }
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    execFile(
      cmd,
      args,
      {
        cwd: opts.cwd,
        env: opts.env,
        timeout: opts.timeoutMs,
        maxBuffer: 10 * 1024 * 1024,
        encoding: 'utf8',
      },
      (err, stdout, stderr) => {
        if (err) {
          const enriched = Object.assign(err, {
            stdout: typeof stdout === 'string' ? stdout : String(stdout || ''),
            stderr: typeof stderr === 'string' ? stderr : String(stderr || ''),
          });
          reject(enriched);
          return;
        }
        resolve({
          stdout: typeof stdout === 'string' ? stdout : String(stdout || ''),
          stderr: typeof stderr === 'string' ? stderr : String(stderr || ''),
        });
      }
    );
  });
}

function readPackageVersion(repoDir: string | null): string {
  if (!repoDir) return '0.0.0';
  try {
    const raw = fs.readFileSync(path.join(repoDir, 'package.json'), 'utf8');
    const parsed = JSON.parse(raw) as { version?: string };
    return typeof parsed.version === 'string' && parsed.version ? parsed.version : '0.1.0';
  } catch {
    return '0.1.0';
  }
}

export class AppAutoUpdater {
  private readonly repoDir: string | null;
  private readonly runner: UpdateCommandRunner;
  private readonly initialCheckDelayMs: number;
  private restartHandler?: (ctx: { repoDir: string; dataDir: string }) => Promise<void> | void;
  private initialTimer: NodeJS.Timeout | null = null;
  private intervalTimer: NodeJS.Timeout | null = null;
  private inFlightCheck: Promise<AppUpdateState> | null = null;
  private state: AppUpdateState;

  constructor(private readonly options: AppAutoUpdaterOptions) {
    this.repoDir =
      options.repoDir === null ? null : resolveAppRepoDir(options.repoDir);
    this.runner = options.commandRunner ?? defaultCommandRunner;
    this.restartHandler = options.restartHandler;
    this.initialCheckDelayMs = options.initialCheckDelayMs ?? DEFAULT_INITIAL_DELAY_MS;

    const envInterval = Number(process.env.COVE_UPDATE_CHECK_INTERVAL_MS || DEFAULT_CHECK_INTERVAL_MS);
    const interval = Math.max(
      MIN_CHECK_INTERVAL_MS,
      Number.isFinite(options.checkIntervalMs)
        ? Number(options.checkIntervalMs)
        : Number.isFinite(envInterval)
          ? envInterval
          : DEFAULT_CHECK_INTERVAL_MS
    );
    const autoCheckEnabled =
      options.autoCheckEnabled ?? process.env.COVE_AUTO_UPDATE_CHECK !== '0';

    this.state = {
      phase: this.repoDir ? 'idle' : 'unsupported',
      supported: Boolean(this.repoDir),
      repoDir: this.repoDir,
      repoSlug: null,
      repoUrl: null,
      compareUrl: null,
      remoteName: 'origin',
      branch: 'main',
      currentVersion: readPackageVersion(this.repoDir),
      localCommit: null,
      localShortCommit: null,
      localCommitSubject: null,
      localCommitDate: null,
      remoteCommit: null,
      remoteShortCommit: null,
      remoteCommitSubject: null,
      remoteCommitDate: null,
      behindCount: 0,
      aheadCount: 0,
      hasUpdate: false,
      pendingCommits: [],
      dirtyWorkingTree: false,
      dirtyFileCount: 0,
      needsInstall: false,
      needsDesktopRebuild: false,
      autoCheckEnabled,
      checkIntervalMs: interval,
      lastCheckedAt: null,
      nextCheckAt: null,
      step: null,
      stepLabel: null,
      lastUpdatedAt: null,
      lastError: this.repoDir ? null : '未检测到 CoveStack Git 仓库目录',
      lastOutputTail: null,
      stashRef: null,
      restartRequired: false,
    };
  }

  setRestartHandler(
    handler: (ctx: { repoDir: string; dataDir: string }) => Promise<void> | void
  ): void {
    this.restartHandler = handler;
  }

  getState(): AppUpdateState {
    return {
      ...this.state,
      pendingCommits: [...this.state.pendingCommits],
    };
  }

  start(): void {
    if (this.repoDir) {
      void this.refreshLocalSnapshot().catch(() => {});
    }

    if (this.options.skipAutoStart || process.env.VITEST || !this.repoDir) {
      return;
    }

    if (this.state.autoCheckEnabled) {
      this.schedulePeriodicChecks(true);
    }
  }

  stop(): void {
    if (this.initialTimer) {
      clearTimeout(this.initialTimer);
      this.initialTimer = null;
    }
    if (this.intervalTimer) {
      clearInterval(this.intervalTimer);
      this.intervalTimer = null;
    }
  }

  updateConfig(patch: {
    autoCheckEnabled?: boolean;
    checkIntervalMs?: number;
  }): AppUpdateState {
    if (typeof patch.autoCheckEnabled === 'boolean') {
      this.state.autoCheckEnabled = patch.autoCheckEnabled;
    }
    if (typeof patch.checkIntervalMs === 'number' && Number.isFinite(patch.checkIntervalMs)) {
      this.state.checkIntervalMs = Math.max(
        MIN_CHECK_INTERVAL_MS,
        Math.round(patch.checkIntervalMs)
      );
    }

    this.stop();
    if (
      this.state.autoCheckEnabled &&
      this.repoDir &&
      !this.options.skipAutoStart &&
      !process.env.VITEST
    ) {
      this.schedulePeriodicChecks(false);
    } else {
      this.state.nextCheckAt = this.state.autoCheckEnabled
        ? Date.now() + this.state.checkIntervalMs
        : null;
    }

    this.emitState();
    return this.getState();
  }

  private schedulePeriodicChecks(includeInitial: boolean): void {
    this.stop();
    if (!this.state.autoCheckEnabled || !this.repoDir) {
      this.state.nextCheckAt = null;
      return;
    }

    if (includeInitial) {
      this.initialTimer = setTimeout(() => {
        this.initialTimer = null;
        void this.checkForUpdates();
      }, this.initialCheckDelayMs);
      this.initialTimer.unref?.();
    }

    this.intervalTimer = setInterval(() => {
      void this.checkForUpdates();
    }, this.state.checkIntervalMs);
    this.intervalTimer.unref?.();
    this.state.nextCheckAt = Date.now() + this.state.checkIntervalMs;
  }

  private emitState(): void {
    this.options.broadcast?.({
      type: 'system:update',
      payload: { update: this.getState() },
    });
  }

  private setStep(step: AppUpdateStep | null, stepLabel: string | null): void {
    this.state.step = step;
    this.state.stepLabel = stepLabel;
    this.emitState();
  }

  private async runCmd(
    cmd: string,
    args: string[],
    timeoutMs = 30_000
  ): Promise<{ stdout: string; stderr: string }> {
    if (!this.repoDir) {
      throw new Error('未检测到 CoveStack Git 仓库目录');
    }
    const env = buildEnrichedEnv({ GIT_TERMINAL_PROMPT: '0' });
    return this.runner(cmd, args, {
      cwd: this.repoDir,
      env,
      timeoutMs,
    });
  }

  private async inspectLocalRepo(): Promise<{
    remoteName: string;
    remoteBranch: string;
    remoteRef: string;
    dirtyFileCount: number;
  }> {
    if (!this.repoDir) {
      throw new Error('未检测到 CoveStack Git 仓库目录');
    }

    this.state.currentVersion = readPackageVersion(this.repoDir);

    const headBranchRes = await this.runCmd('git', ['rev-parse', '--abbrev-ref', 'HEAD']);
    const headBranch = headBranchRes.stdout.trim();
    if (!headBranch || headBranch === 'HEAD') {
      throw new Error('当前仓库处于 Detached HEAD 状态，无法执行分支自动更新');
    }

    let remoteName = 'origin';
    let remoteBranch = headBranch;
    try {
      const upstreamRes = await this.runCmd('git', [
        'rev-parse',
        '--abbrev-ref',
        '--symbolic-full-name',
        '@{u}',
      ]);
      const upstream = upstreamRes.stdout.trim();
      const slashIdx = upstream.indexOf('/');
      if (slashIdx > 0) {
        remoteName = upstream.slice(0, slashIdx);
        remoteBranch = upstream.slice(slashIdx + 1);
      }
    } catch {
      // No explicit upstream configured; default to origin/<current-branch>
    }

    this.state.remoteName = remoteName;
    this.state.branch = headBranch;

    try {
      const remoteUrlRes = await this.runCmd('git', ['remote', 'get-url', remoteName]);
      const gh = parseGitHubRepoUrl(remoteUrlRes.stdout);
      this.state.repoSlug = gh?.slug ?? null;
      this.state.repoUrl = gh?.repoUrl ?? null;
    } catch {
      this.state.repoSlug = null;
      this.state.repoUrl = null;
    }

    const logRes = await this.runCmd('git', [
      'log',
      '-1',
      '--pretty=format:%H%x1f%h%x1f%s%x1f%cI',
    ]);
    const [sha, shortSha, subject, date] = logRes.stdout.trim().split('\x1f');
    this.state.localCommit = sha || null;
    this.state.localShortCommit = shortSha || null;
    this.state.localCommitSubject = subject || null;
    this.state.localCommitDate = date || null;

    const statusRes = await this.runCmd('git', ['status', '--porcelain']);
    const dirtyLines = statusRes.stdout
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter(Boolean);
    this.state.dirtyWorkingTree = dirtyLines.length > 0;
    this.state.dirtyFileCount = dirtyLines.length;

    return {
      remoteName,
      remoteBranch,
      remoteRef: `${remoteName}/${remoteBranch}`,
      dirtyFileCount: dirtyLines.length,
    };
  }

  async refreshLocalSnapshot(): Promise<AppUpdateState> {
    if (!this.repoDir) return this.getState();
    try {
      await this.inspectLocalRepo();
      this.emitState();
    } catch {
      // ignore local inspection error on initial boot
    }
    return this.getState();
  }

  async checkForUpdates(): Promise<AppUpdateState> {
    if (this.state.phase === 'updating' || this.state.phase === 'restarting') {
      return this.getState();
    }
    if (this.inFlightCheck) {
      return this.inFlightCheck;
    }

    this.inFlightCheck = this.performCheck().finally(() => {
      this.inFlightCheck = null;
    });
    return this.inFlightCheck;
  }

  private async performCheck(): Promise<AppUpdateState> {
    if (!this.repoDir) {
      this.state.phase = 'unsupported';
      this.state.supported = false;
      this.state.lastError = '未检测到 CoveStack Git 仓库目录';
      this.emitState();
      return this.getState();
    }

    this.state.phase = 'checking';
    this.state.lastError = null;
    this.state.lastOutputTail = null;
    this.emitState();

    try {
      const { remoteName, remoteBranch, remoteRef } = await this.inspectLocalRepo();
      await this.runCmd('git', ['fetch', remoteName, remoteBranch, '--quiet'], 25_000);

      const remoteLogRes = await this.runCmd('git', [
        'log',
        '-1',
        remoteRef,
        '--pretty=format:%H%x1f%h%x1f%s%x1f%cI',
      ]);
      const [rSha, rShort, rSubject, rDate] = remoteLogRes.stdout.trim().split('\x1f');
      this.state.remoteCommit = rSha || null;
      this.state.remoteShortCommit = rShort || null;
      this.state.remoteCommitSubject = rSubject || null;
      this.state.remoteCommitDate = rDate || null;

      const behindRes = await this.runCmd('git', ['rev-list', '--count', `HEAD..${remoteRef}`]);
      const aheadRes = await this.runCmd('git', ['rev-list', '--count', `${remoteRef}..HEAD`]);
      const behindCount = Number.parseInt(behindRes.stdout.trim(), 10) || 0;
      const aheadCount = Number.parseInt(aheadRes.stdout.trim(), 10) || 0;

      this.state.behindCount = behindCount;
      this.state.aheadCount = aheadCount;
      this.state.hasUpdate = behindCount > 0;

      if (behindCount > 0) {
        const commitsRes = await this.runCmd('git', [
          'log',
          `HEAD..${remoteRef}`,
          '--pretty=format:%H%x1f%h%x1f%s%x1f%an%x1f%cI',
          '-n',
          '10',
        ]);
        const commits: AppUpdateCommit[] = commitsRes.stdout
          .split(/\r?\n/)
          .filter(Boolean)
          .map((line) => {
            const [sha, shortSha, subject, author, date] = line.split('\x1f');
            return {
              sha: sha || '',
              shortSha: shortSha || '',
              subject: subject || '',
              author: author || '',
              date: date || '',
            };
          });
        this.state.pendingCommits = commits;

        const diffFilesRes = await this.runCmd('git', [
          'diff',
          '--name-only',
          `HEAD..${remoteRef}`,
        ]);
        const changedFiles = diffFilesRes.stdout
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        this.state.needsInstall =
          changedFiles.some((f) => f === 'package-lock.json' || f.endsWith('package.json')) ||
          !fs.existsSync(path.join(this.repoDir, 'node_modules'));
        this.state.needsDesktopRebuild = changedFiles.some((f) => f.startsWith('src-tauri/'));
        this.state.compareUrl =
          this.state.repoUrl && this.state.localShortCommit && this.state.remoteShortCommit
            ? `${this.state.repoUrl}/compare/${this.state.localShortCommit}...${this.state.remoteShortCommit}`
            : null;
      } else {
        this.state.pendingCommits = [];
        this.state.needsInstall = false;
        this.state.needsDesktopRebuild = false;
        this.state.compareUrl = null;
      }

      const now = Date.now();
      this.state.phase = this.state.hasUpdate ? 'available' : 'up_to_date';
      this.state.lastCheckedAt = now;
      this.state.nextCheckAt = this.state.autoCheckEnabled
        ? now + this.state.checkIntervalMs
        : null;
      this.state.lastError = null;
      this.emitState();
      return this.getState();
    } catch (err) {
      const now = Date.now();
      const formatted = formatCommandError(err);
      this.state.phase = 'error';
      this.state.lastCheckedAt = now;
      this.state.nextCheckAt = this.state.autoCheckEnabled
        ? now + this.state.checkIntervalMs
        : null;
      this.state.lastError = formatted.message;
      this.state.lastOutputTail = formatted.outputTail;
      this.emitState();
      return this.getState();
    }
  }

  async applyUpdate(opts?: { autoStash?: boolean }): Promise<AppUpdateState> {
    if (this.state.phase === 'updating' || this.state.phase === 'restarting') {
      const err = new Error('更新正在进行中，请稍候');
      (err as Error & { statusCode?: number }).statusCode = 409;
      throw err;
    }

    if (!this.repoDir) {
      this.state.phase = 'unsupported';
      this.state.supported = false;
      this.state.lastError = '未检测到 CoveStack Git 仓库目录';
      this.emitState();
      return this.getState();
    }

    let didStash = false;
    let mergeCompleted = false;

    this.state.phase = 'updating';
    this.state.lastError = null;
    this.state.lastOutputTail = null;
    this.state.restartRequired = false;
    this.setStep('fetching', '拉取 GitHub 最新代码…');

    try {
      const { remoteName, remoteBranch, remoteRef, dirtyFileCount } =
        await this.inspectLocalRepo();

      await this.runCmd('git', ['fetch', remoteName, remoteBranch, '--quiet'], 25_000);

      const behindRes = await this.runCmd('git', ['rev-list', '--count', `HEAD..${remoteRef}`]);
      const aheadRes = await this.runCmd('git', ['rev-list', '--count', `${remoteRef}..HEAD`]);
      const behindCount = Number.parseInt(behindRes.stdout.trim(), 10) || 0;
      const aheadCount = Number.parseInt(aheadRes.stdout.trim(), 10) || 0;
      this.state.behindCount = behindCount;
      this.state.aheadCount = aheadCount;

      if (behindCount === 0) {
        await this.inspectLocalRepo();
        this.state.phase = 'up_to_date';
        this.state.hasUpdate = false;
        this.state.pendingCommits = [];
        this.state.compareUrl = null;
        this.state.needsInstall = false;
        this.state.needsDesktopRebuild = false;
        this.state.lastCheckedAt = Date.now();
        this.setStep(null, null);
        return this.getState();
      }

      if (aheadCount > 0) {
        this.state.phase = 'error';
        this.state.lastError = `本地分支领先远端 ${aheadCount} 个提交，为避免覆盖本地提交请先手动同步。`;
        this.setStep(null, null);
        return this.getState();
      }

      const diffFilesRes = await this.runCmd('git', [
        'diff',
        '--name-only',
        `HEAD..${remoteRef}`,
      ]);
      const changedFiles = diffFilesRes.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const needsInstall =
        changedFiles.some((f) => f === 'package-lock.json' || f.endsWith('package.json')) ||
        !fs.existsSync(path.join(this.repoDir, 'node_modules'));
      const needsDesktopRebuild = changedFiles.some((f) => f.startsWith('src-tauri/'));
      this.state.needsInstall = needsInstall;
      this.state.needsDesktopRebuild = needsDesktopRebuild;

      if (dirtyFileCount > 0 && !opts?.autoStash) {
        this.state.phase = 'error';
        this.state.lastError = `本地工作区有 ${dirtyFileCount} 处未提交改动。请先提交或清理，或勾选「自动暂存本地改动 (git stash)」后重试。`;
        this.setStep(null, null);
        return this.getState();
      }

      if (dirtyFileCount > 0 && opts?.autoStash) {
        this.setStep('stashing', '暂存本地未提交改动…');
        await this.runCmd('git', [
          'stash',
          'push',
          '-u',
          '-m',
          `coveworker-auto-update-${Date.now()}`,
        ]);
        didStash = true;
        this.state.stashRef = 'stash@{0}';
      }

      this.setStep('pulling', '合并 GitHub 最新代码…');
      await this.runCmd('git', ['merge', '--ff-only', remoteRef], 60_000);
      mergeCompleted = true;

      if (!this.options.skipBuild && needsInstall) {
        this.setStep('installing', '安装更新的依赖 (npm install)…');
        const res = await this.runCmd('npm', ['install'], 300_000);
        this.state.lastOutputTail = tailOutput([res.stdout, res.stderr].filter(Boolean).join('\n'));
      }

      if (!this.options.skipBuild) {
        this.setStep('building', '重新构建服务端与前端 (npm run build)…');
        const res = await this.runCmd('npm', ['run', 'build'], 300_000);
        this.state.lastOutputTail = tailOutput([res.stdout, res.stderr].filter(Boolean).join('\n'));
      }

      if (didStash) {
        this.setStep('unstashing', '恢复暂存的本地改动…');
        try {
          await this.runCmd('git', ['stash', 'pop']);
          this.state.stashRef = null;
        } catch (stashErr) {
          const formatted = formatCommandError(stashErr);
          const note = `注意：代码已更新，但恢复暂存改动 (git stash pop) 时存在冲突，暂存仍保留在 stash@{0}。\n${formatted.outputTail || formatted.message}`;
          this.state.stashRef = 'stash@{0}';
          this.state.lastOutputTail = tailOutput(
            [this.state.lastOutputTail || '', note].filter(Boolean).join('\n\n')
          );
        }
      }

      await this.inspectLocalRepo();
      const remoteLogRes = await this.runCmd('git', [
        'log',
        '-1',
        remoteRef,
        '--pretty=format:%H%x1f%h%x1f%s%x1f%cI',
      ]);
      const [rSha, rShort, rSubject, rDate] = remoteLogRes.stdout.trim().split('\x1f');
      this.state.remoteCommit = rSha || this.state.localCommit;
      this.state.remoteShortCommit = rShort || this.state.localShortCommit;
      this.state.remoteCommitSubject = rSubject || this.state.localCommitSubject;
      this.state.remoteCommitDate = rDate || this.state.localCommitDate;
      this.state.behindCount = 0;
      this.state.aheadCount = 0;
      this.state.hasUpdate = false;
      this.state.pendingCommits = [];
      this.state.compareUrl = null;
      this.state.needsInstall = false;
      this.state.needsDesktopRebuild = needsDesktopRebuild;
      this.state.lastCheckedAt = Date.now();
      this.state.lastUpdatedAt = Date.now();
      this.state.lastError = null;

      const isDevMode =
        Boolean(process.argv[1]?.endsWith('.ts')) || process.env.COVE_DEV_MODE === '1';

      if (this.restartHandler && !isDevMode) {
        this.state.phase = 'restarting';
        this.state.restartRequired = true;
        this.setStep('restarting', '更新完成，正在重启服务并刷新页面…');
        const handler = this.restartHandler;
        const repoDir = this.repoDir;
        const dataDir = this.options.dataDir;
        const restartTimer = setTimeout(() => {
          void handler({ repoDir, dataDir });
        }, 600);
        restartTimer.unref?.();
      } else {
        this.state.phase = 'updated';
        this.state.restartRequired = false;
        this.setStep(null, null);
      }

      return this.getState();
    } catch (err) {
      if (didStash && !mergeCompleted) {
        try {
          await this.runCmd('git', ['stash', 'pop']);
          this.state.stashRef = null;
        } catch {
          this.state.stashRef = 'stash@{0}';
        }
      }
      const formatted = formatCommandError(err);
      this.state.phase = 'error';
      this.state.lastError = formatted.message;
      this.state.lastOutputTail = formatted.outputTail;
      this.setStep(null, null);
      return this.getState();
    }
  }
}
