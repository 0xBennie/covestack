import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { buildEnrichedEnv } from '../config.js';

const execFileAsync = promisify(execFile);

export interface TabbitDiagnoseResult {
  ok: boolean;
  installed: boolean;
  binaryPath: string;
  instanceId?: string;
  data?: unknown;
  stderr?: string;
  error?: string;
}

export interface TabbitExecResult {
  ok: boolean;
  binaryPath: string;
  instanceId?: string;
  output?: unknown;
  rawStdout?: string;
  stderr?: string;
  error?: string;
}

export function resolveTabbitCliPath(): string {
  if (process.env.COVE_TABBIT_CLI?.trim()) {
    return process.env.COVE_TABBIT_CLI.trim();
  }
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(localAppData, 'Tabbit', 'LocalAgent', 'bin', 'tabbit-cli.exe');
  }
  return path.join(os.homedir(), '.local', 'bin', 'tabbit-cli');
}

function extractInstanceId(stderr: string): string | undefined {
  const match = stderr.match(/TABBIT_PLAYWRIGHT_INSTANCE=([0-9A-Fa-f]{8,32})/);
  return match?.[1];
}

function tryParseJson(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return trimmed;
  }
}

export async function runTabbitDiagnose(options?: {
  taskName?: string;
  instanceId?: string;
}): Promise<TabbitDiagnoseResult> {
  const binaryPath = resolveTabbitCliPath();
  if (!fs.existsSync(binaryPath)) {
    return {
      ok: false,
      installed: false,
      binaryPath,
      error: `未找到 tabbit-cli（预期路径：${binaryPath}）。请确认已安装 Tabbit 浏览器并启用 LocalAgent CLI。`,
    };
  }

  const args = ['diagnose'];
  if (options?.taskName?.trim()) {
    args.push('--task', options.taskName.trim());
  }

  const extraEnv: Record<string, string> = {};
  if (options?.instanceId?.trim()) {
    extraEnv.TABBIT_PLAYWRIGHT_INSTANCE = options.instanceId.trim();
  }

  try {
    const { stdout, stderr } = await execFileAsync(binaryPath, args, {
      env: buildEnrichedEnv(extraEnv),
      timeout: 15_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    const instanceId = extractInstanceId(stderr) || options?.instanceId;
    return {
      ok: true,
      installed: true,
      binaryPath,
      instanceId,
      data: tryParseJson(stdout),
      stderr: stderr.trim() || undefined,
    };
  } catch (err) {
    const e = err as { message?: string; stdout?: string; stderr?: string };
    return {
      ok: false,
      installed: true,
      binaryPath,
      instanceId: extractInstanceId(e.stderr || '') || options?.instanceId,
      data: e.stdout ? tryParseJson(e.stdout) : undefined,
      stderr: e.stderr?.trim() || undefined,
      error: e.message || 'tabbit-cli diagnose 执行失败',
    };
  }
}

export async function runTabbitNodejs(options: {
  taskName: string;
  script: string;
  claimTabId?: number;
  group?: boolean;
  instanceId?: string;
  timeoutMs?: number;
}): Promise<TabbitExecResult> {
  const binaryPath = resolveTabbitCliPath();
  if (!fs.existsSync(binaryPath)) {
    return {
      ok: false,
      binaryPath,
      error: `未找到 tabbit-cli（预期路径：${binaryPath}）`,
    };
  }

  let instanceId = options.instanceId?.trim();
  if (!instanceId) {
    const diag = await runTabbitDiagnose();
    if (diag.instanceId) instanceId = diag.instanceId;
  }

  const args = ['nodejs', '--task', options.taskName.trim() || 'CoveStack Task'];
  if (options.claimTabId !== undefined) {
    args.push('--claim', `tab:${options.claimTabId}`);
  }
  if (options.group) {
    args.push('--group');
  }

  const extraEnv: Record<string, string> = {};
  if (instanceId) {
    extraEnv.TABBIT_PLAYWRIGHT_INSTANCE = instanceId;
  }

  const timeoutMs = Math.min(Math.max(options.timeoutMs ?? 45_000, 3_000), 120_000);

  return new Promise((resolve) => {
    const child = spawn(binaryPath, args, {
      env: buildEnrichedEnv(extraEnv),
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill('SIGTERM');
      resolve({
        ok: false,
        binaryPath,
        instanceId: extractInstanceId(stderr) || instanceId,
        rawStdout: stdout.trim() || undefined,
        stderr: stderr.trim() || undefined,
        error: `tabbit-cli nodejs 执行超时（>${timeoutMs}ms）`,
      });
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        ok: false,
        binaryPath,
        instanceId,
        error: err.message,
      });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const detectedInstance = extractInstanceId(stderr) || instanceId;
      if (code === 0) {
        resolve({
          ok: true,
          binaryPath,
          instanceId: detectedInstance,
          output: tryParseJson(stdout),
          rawStdout: stdout.trim() || undefined,
          stderr: stderr.trim() || undefined,
        });
      } else {
        resolve({
          ok: false,
          binaryPath,
          instanceId: detectedInstance,
          output: stdout.trim() ? tryParseJson(stdout) : undefined,
          rawStdout: stdout.trim() || undefined,
          stderr: stderr.trim() || undefined,
          error: stderr.trim() || stdout.trim() || `tabbit-cli exited with code ${code}`,
        });
      }
    });

    child.stdin.write(options.script);
    child.stdin.end();
  });
}

export async function runTabbitOpen(options: {
  url?: string;
  taskName?: string;
  claimTabId?: number;
  observe?: boolean;
  maxChars?: number;
  group?: boolean;
  instanceId?: string;
}): Promise<TabbitExecResult> {
  const taskName = options.taskName?.trim() || 'CoveStack Browse';
  const maxChars = Math.min(Math.max(options.maxChars ?? 4000, 500), 16_000);
  const lines: string[] = [];
  if (options.url?.trim()) {
    const safeUrl = JSON.stringify(options.url.trim());
    lines.push(`await page.goto(${safeUrl}, { waitUntil: "domcontentloaded", timeout: 30000 });`);
  }
  if (options.observe !== false) {
    lines.push(`const snapshot = await tabbit.observe({ frames: "none", maxChars: ${maxChars} });`);
    lines.push(`return { title: await page.title(), url: page.url(), snapshot };`);
  } else {
    lines.push(`return { title: await page.title(), url: page.url() };`);
  }

  return runTabbitNodejs({
    taskName,
    script: lines.join('\n'),
    claimTabId: options.claimTabId,
    group: options.group,
    instanceId: options.instanceId,
  });
}

export async function runTabbitFinish(options: {
  taskName: string;
  discard?: boolean;
  instanceId?: string;
}): Promise<TabbitExecResult> {
  const binaryPath = resolveTabbitCliPath();
  if (!fs.existsSync(binaryPath)) {
    return { ok: false, binaryPath, error: `未找到 tabbit-cli（预期路径：${binaryPath}）` };
  }

  const args = ['finish', '--task', options.taskName.trim()];
  if (options.discard) args.push('--discard');

  const extraEnv: Record<string, string> = {};
  if (options.instanceId?.trim()) {
    extraEnv.TABBIT_PLAYWRIGHT_INSTANCE = options.instanceId.trim();
  }

  try {
    const { stdout, stderr } = await execFileAsync(binaryPath, args, {
      env: buildEnrichedEnv(extraEnv),
      timeout: 15_000,
    });
    return {
      ok: true,
      binaryPath,
      instanceId: extractInstanceId(stderr) || options.instanceId,
      output: tryParseJson(stdout),
      stderr: stderr.trim() || undefined,
    };
  } catch (err) {
    const e = err as { message?: string; stderr?: string };
    return {
      ok: false,
      binaryPath,
      stderr: e.stderr?.trim() || undefined,
      error: e.message || 'tabbit-cli finish 执行失败',
    };
  }
}
