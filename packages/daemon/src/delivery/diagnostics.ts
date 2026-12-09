import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';
import type { DeliveryDiagnostics, GhCliStatus, Project } from '@coveworker/shared';
import { buildEnrichedEnv } from '../config.js';
import { parseGitHubRepoUrl } from '../updater/auto-updater.js';
import { getCurrentBranch, getGitRemoteUrl, isGitRepo } from '../workers/worktree.js';

const execFileAsync = promisify(execFile);

export type DeliveryCommandRunner = (
  cmd: string,
  args: string[],
  opts: { cwd?: string; env: NodeJS.ProcessEnv; timeout: number }
) => Promise<{ stdout: string; stderr: string }>;

const defaultCommandRunner: DeliveryCommandRunner = async (cmd, args, opts) => {
  return execFileAsync(cmd, args, {
    cwd: opts.cwd,
    env: opts.env,
    timeout: opts.timeout,
    maxBuffer: 4 * 1024 * 1024,
  });
};

/**
 * Normalize a GitHub repo slug or URL (https/ssh) into `owner/repo`.
 */
export function normalizeGithubRepoSlug(raw?: string | null): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;

  const parsed = parseGitHubRepoUrl(trimmed);
  if (parsed) return parsed.slug;

  const stripped = trimmed.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(stripped)) {
    return stripped;
  }
  return null;
}

function getExecErrorText(err: unknown): {
  code?: string | number;
  killed?: boolean;
  combined: string;
} {
  if (!err || typeof err !== 'object') {
    return { combined: String(err ?? '') };
  }
  const rec = err as {
    code?: string | number;
    killed?: boolean;
    stdout?: string | Buffer;
    stderr?: string | Buffer;
    message?: string;
  };
  const parts = [
    typeof rec.stderr === 'string' ? rec.stderr : rec.stderr?.toString('utf8'),
    typeof rec.stdout === 'string' ? rec.stdout : rec.stdout?.toString('utf8'),
    rec.message,
  ].filter(Boolean);
  return {
    code: rec.code,
    killed: rec.killed,
    combined: parts.join('\n'),
  };
}

export async function detectGhCliStatus(
  runner: DeliveryCommandRunner = defaultCommandRunner
): Promise<{
  ghCliInstalled: boolean;
  ghCliAuthed: boolean;
  ghCliStatus: GhCliStatus;
  ghCliMessage: string;
}> {
  const env = buildEnrichedEnv();

  try {
    await runner('gh', ['--version'], { env, timeout: 4000 });
  } catch (err) {
    const info = getExecErrorText(err);
    if (info.code === 'ENOENT' || /not found|enoent/i.test(info.combined)) {
      return {
        ghCliInstalled: false,
        ghCliAuthed: false,
        ghCliStatus: 'not_installed',
        ghCliMessage: '未安装 GitHub CLI（可执行 brew install gh）',
      };
    }
    const brief =
      info.combined
        .split('\n')
        .map((l) => l.trim())
        .find(Boolean)
        ?.slice(0, 100) || '未知错误';
    return {
      ghCliInstalled: false,
      ghCliAuthed: false,
      ghCliStatus: 'error',
      ghCliMessage: `gh 启动异常：${brief}`,
    };
  }

  try {
    const { stdout, stderr } = await runner('gh', ['auth', 'status'], { env, timeout: 8000 });
    const combined = `${stdout}\n${stderr}`;
    const accountMatch = combined.match(/(?:account|as)\s+([A-Za-z0-9_-]+)/i);
    const account = accountMatch?.[1];
    return {
      ghCliInstalled: true,
      ghCliAuthed: true,
      ghCliStatus: 'authed',
      ghCliMessage: account ? `gh 已登录授权 (${account})` : 'gh 已登录授权',
    };
  } catch (err) {
    const info = getExecErrorText(err);
    if (info.killed || info.code === 'ETIMEDOUT' || /timed out/i.test(info.combined)) {
      return {
        ghCliInstalled: true,
        ghCliAuthed: false,
        ghCliStatus: 'error',
        ghCliMessage: 'gh 认证检查超时（请检查网络/代理或手动运行 gh auth status）',
      };
    }
    if (/not logged|no oauth|gh auth login|none of the git/i.test(info.combined)) {
      return {
        ghCliInstalled: true,
        ghCliAuthed: false,
        ghCliStatus: 'unauthenticated',
        ghCliMessage: 'gh 已安装但未登录（请运行 gh auth login）',
      };
    }
    const brief =
      info.combined
        .split('\n')
        .map((l) => l.trim())
        .find(Boolean)
        ?.slice(0, 100) || '未知错误';
    return {
      ghCliInstalled: true,
      ghCliAuthed: false,
      ghCliStatus: 'error',
      ghCliMessage: `gh 检查异常：${brief}`,
    };
  }
}

export async function collectDeliveryDiagnostics(
  project: Project,
  deps?: { commandRunner?: DeliveryCommandRunner }
): Promise<DeliveryDiagnostics> {
  const repoExists = fs.existsSync(project.repoPath);
  const gitOk = repoExists ? await isGitRepo(project.repoPath) : false;
  const currentBranch = gitOk ? await getCurrentBranch(project.repoPath) : null;
  const remote = gitOk ? await getGitRemoteUrl(project.repoPath) : null;
  const detectedGithubRepo = remote ? (parseGitHubRepoUrl(remote.remoteUrl)?.slug ?? null) : null;
  const configuredRepo = normalizeGithubRepoSlug(project.deliveryProfile.githubRepo);
  const githubRepoMismatch = Boolean(
    configuredRepo &&
      detectedGithubRepo &&
      configuredRepo.toLowerCase() !== detectedGithubRepo.toLowerCase()
  );
  const gh = await detectGhCliStatus(deps?.commandRunner);

  return {
    projectName: project.name,
    repoPath: project.repoPath,
    repoExists,
    isGitRepo: gitOk,
    currentBranch,
    remoteName: remote?.remoteName ?? null,
    remoteUrl: remote?.remoteUrl ?? null,
    detectedGithubRepo,
    githubRepoMismatch,
    ghCliInstalled: gh.ghCliInstalled,
    ghCliAuthed: gh.ghCliAuthed,
    ghCliStatus: gh.ghCliStatus,
    ghCliMessage: gh.ghCliMessage,
  };
}
