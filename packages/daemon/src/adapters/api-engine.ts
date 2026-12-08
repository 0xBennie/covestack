import { exec } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ApiWireFormat, EngineConfig, RolePermission } from '@coveworker/shared';
import { buildEnrichedEnv } from '../config.js';
import {
  detectRateLimitMessage,
  type AdapterHealthResult,
  type AdapterRunOptions,
  type CliAdapter,
} from './base.js';

const SECRET_ENV_KEY_RE = /(api[_-]?key|token|secret|password|authorization)/i;
const SESSION_DIR = path.join(os.tmpdir(), 'coveworker-api-sessions');
const MAX_TOOL_TURNS = 20;
const MAX_FILE_READ_CHARS = 32_000;
const MAX_CMD_OUTPUT_CHARS = 16_000;

export interface ResolvedApiConnection {
  apiFormat: ApiWireFormat;
  baseUrl: string;
  apiKey: string;
  apiKeyEnv: string;
  isLocalEndpoint: boolean;
}

export function maskApiSecret(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

/**
 * Strip raw API keys / tokens from EngineConfig before sending over REST or WebSocket.
 */
export function sanitizeEngineForClient(engine: EngineConfig): EngineConfig {
  const env = engine.envVars || {};
  const sanitizedEnv: Record<string, string> = {};
  let hasSecret = false;
  let maskedHint = '';

  for (const [k, v] of Object.entries(env)) {
    if (k === 'COVE_API_KEY' || SECRET_ENV_KEY_RE.test(k)) {
      if (typeof v === 'string' && v.trim()) {
        hasSecret = true;
        if (!maskedHint) maskedHint = maskApiSecret(v);
      }
      continue;
    }
    sanitizedEnv[k] = v;
  }

  if (engine.type === 'api') {
    const envName = (env.COVE_API_KEY_ENV || '').trim();
    const fromProcessEnv = envName ? (process.env[envName] || '').trim() : '';
    if (hasSecret || fromProcessEnv) {
      sanitizedEnv.COVE_API_KEY_SET = '1';
      sanitizedEnv.COVE_API_KEY_HINT = maskedHint || maskApiSecret(fromProcessEnv);
    }
  }

  return {
    ...engine,
    envVars: sanitizedEnv,
  };
}

export function sanitizeEnginesForClient(engines: EngineConfig[]): EngineConfig[] {
  return engines.map(sanitizeEngineForClient);
}

export function resolveApiConnection(engine: EngineConfig): ResolvedApiConnection {
  const env = engine.envVars || {};
  const rawUrl = (env.COVE_API_BASE_URL || engine.binaryPath || '').trim().replace(/\/+$/, '');
  const rawFormat = (env.COVE_API_FORMAT || engine.argsTemplate || '').trim().toLowerCase();
  const apiFormat: ApiWireFormat =
    rawFormat === 'anthropic' ||
    (!rawFormat && /anthropic\.com/i.test(rawUrl))
      ? 'anthropic'
      : 'openai';

  const apiKeyEnv = (env.COVE_API_KEY_ENV || '').trim();
  const directKey = (env.COVE_API_KEY || '').trim();
  const envKey = apiKeyEnv ? (process.env[apiKeyEnv] || '').trim() : '';
  const apiKey = directKey || envKey;

  let isLocalEndpoint = false;
  try {
    const parsed = new URL(rawUrl);
    isLocalEndpoint = ['localhost', '127.0.0.1', '::1'].includes(parsed.hostname.toLowerCase());
  } catch {
    isLocalEndpoint = false;
  }

  return {
    apiFormat,
    baseUrl: rawUrl,
    apiKey,
    apiKeyEnv,
    isLocalEndpoint,
  };
}

function buildAnthropicEndpoint(baseUrl: string): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (clean.endsWith('/v1/messages') || clean.endsWith('/messages')) return clean;
  if (clean.endsWith('/v1')) return `${clean}/messages`;
  return `${clean}/v1/messages`;
}

function buildOpenAiEndpoint(baseUrl: string): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (clean.endsWith('/chat/completions')) return clean;
  if (/\/v\d+(?:beta)?(?:\/openai)?$/i.test(clean)) return `${clean}/chat/completions`;
  return `${clean}/v1/chat/completions`;
}

export interface ApiProbeInput {
  apiFormat: ApiWireFormat;
  baseUrl: string;
  apiKey?: string;
  apiKeyEnv?: string;
  existingEngine?: EngineConfig | null;
  model: string;
}

export interface ApiProbeResult {
  ok: boolean;
  latencyMs: number;
  apiFormat: ApiWireFormat;
  endpoint: string;
  model: string;
  message: string;
}

export async function probeApiConnection(input: ApiProbeInput): Promise<ApiProbeResult> {
  const started = Date.now();
  const existingKey = input.existingEngine?.envVars?.COVE_API_KEY?.trim() || '';
  const envKey = input.apiKeyEnv?.trim() ? (process.env[input.apiKeyEnv.trim()] || '').trim() : '';
  const apiKey = (input.apiKey || '').trim() || envKey || existingKey;
  const endpoint =
    input.apiFormat === 'anthropic'
      ? buildAnthropicEndpoint(input.baseUrl)
      : buildOpenAiEndpoint(input.baseUrl);

  let isLocal = false;
  try {
    const u = new URL(input.baseUrl);
    isLocal = ['localhost', '127.0.0.1', '::1'].includes(u.hostname.toLowerCase());
  } catch {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      apiFormat: input.apiFormat,
      endpoint,
      model: input.model,
      message: 'Base URL 格式无效，请填写完整的 http(s):// 地址',
    };
  }

  if (!apiKey && !isLocal) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      apiFormat: input.apiFormat,
      endpoint,
      model: input.model,
      message: '请填写 API Key 或指定已设置的环境变量名',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    let body: Record<string, unknown>;

    if (input.apiFormat === 'anthropic') {
      if (apiKey) {
        headers['x-api-key'] = apiKey;
        headers.Authorization = `Bearer ${apiKey}`;
      }
      headers['anthropic-version'] = '2023-06-01';
      body = {
        model: input.model,
        max_tokens: 16,
        messages: [{ role: 'user', content: 'Reply with OK' }],
      };
    } else {
      if (apiKey) {
        headers.Authorization = `Bearer ${apiKey}`;
      }
      body = {
        model: input.model,
        max_tokens: 16,
        messages: [{ role: 'user', content: 'Reply with OK' }],
      };
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const raw = await res.text();
    const latencyMs = Date.now() - started;

    if (!res.ok) {
      let detail = raw.slice(0, 220);
      try {
        const parsed = JSON.parse(raw) as {
          error?: { message?: string } | string;
          message?: string;
        };
        if (typeof parsed.error === 'string') detail = parsed.error;
        else if (parsed.error?.message) detail = parsed.error.message;
        else if (parsed.message) detail = parsed.message;
      } catch {
        // keep raw snippet
      }
      return {
        ok: false,
        latencyMs,
        apiFormat: input.apiFormat,
        endpoint,
        model: input.model,
        message: `HTTP ${res.status}: ${detail || '请求被拒绝'}`,
      };
    }

    return {
      ok: true,
      latencyMs,
      apiFormat: input.apiFormat,
      endpoint,
      model: input.model,
      message: `API 连通成功 (${latencyMs}ms)`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      apiFormat: input.apiFormat,
      endpoint,
      model: input.model,
      message: err instanceof Error ? err.message : '网络请求失败',
    };
  } finally {
    clearTimeout(timer);
  }
}

interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

function buildCodingTools(canWrite: boolean): ToolDefinition[] {
  const tools: ToolDefinition[] = [
    {
      name: 'list_files',
      description: 'List files and directories inside the workspace (relative to workspace root).',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: 'Optional relative directory path (defaults to ".")',
          },
          maxDepth: {
            type: 'integer',
            description: 'Maximum directory depth (1 to 4, default 2)',
          },
        },
      },
    },
    {
      name: 'read_file',
      description: 'Read a text file inside the workspace with optional line range.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative path to the file' },
          startLine: { type: 'integer', description: '1-based start line (optional)' },
          endLine: { type: 'integer', description: '1-based end line (optional)' },
        },
        required: ['path'],
      },
    },
    {
      name: 'search_files',
      description: 'Search for a text or regex pattern across files in the workspace.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: 'Text or regular expression to search for' },
          path: { type: 'string', description: 'Optional relative subdirectory or file' },
        },
        required: ['pattern'],
      },
    },
  ];

  if (canWrite) {
    tools.push(
      {
        name: 'write_file',
        description:
          'Create a new file or overwrite an existing file inside the isolated workspace.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Relative file path inside workspace' },
            content: { type: 'string', description: 'Complete file contents to write' },
          },
          required: ['path', 'content'],
        },
      },
      {
        name: 'edit_file',
        description: 'Replace an exact target snippet in an existing workspace file.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Relative file path inside workspace' },
            oldText: { type: 'string', description: 'Exact existing text to replace' },
            newText: { type: 'string', description: 'Replacement text' },
          },
          required: ['path', 'oldText', 'newText'],
        },
      },
      {
        name: 'run_command',
        description:
          'Execute a shell command inside the isolated workspace (e.g. run tests, git status, typecheck).',
        parameters: {
          type: 'object',
          properties: {
            command: { type: 'string', description: 'Shell command string to run' },
          },
          required: ['command'],
        },
      }
    );
  }

  return tools;
}

function resolveWorkspacePath(cwd: string, relOrAbs: string): string {
  const root = fs.realpathSync(cwd);
  const candidate = path.resolve(root, relOrAbs || '.');
  const parentDir = fs.existsSync(candidate) ? candidate : path.dirname(candidate);
  const realParent = fs.existsSync(parentDir) ? fs.realpathSync(parentDir) : candidate;
  if (
    realParent !== root &&
    !realParent.startsWith(root + path.sep) &&
    candidate !== root &&
    !candidate.startsWith(root + path.sep)
  ) {
    throw new Error(`Path escapes workspace root: ${relOrAbs}`);
  }
  return candidate;
}

const IGNORED_DIRS = new Set(['.git', 'node_modules', 'dist', '.next', 'target', '__pycache__']);

function walkDirectory(root: string, dir: string, depth: number, maxDepth: number, out: string[]) {
  if (depth > maxDepth || out.length >= 300) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (out.length >= 300) break;
    if (IGNORED_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(root, full);
    if (entry.isDirectory()) {
      out.push(`${rel}/`);
      if (depth < maxDepth) {
        walkDirectory(root, full, depth + 1, maxDepth, out);
      }
    } else {
      out.push(rel);
    }
  }
}

function searchWorkspaceFiles(root: string, targetDir: string, pattern: string): string {
  let regex: RegExp;
  try {
    regex = new RegExp(pattern, 'i');
  } catch {
    regex = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  }

  const hits: string[] = [];
  const visit = (p: string) => {
    if (hits.length >= 120) return;
    let stat: fs.Stats;
    try {
      stat = fs.statSync(p);
    } catch {
      return;
    }
    if (stat.isDirectory()) {
      const base = path.basename(p);
      if (p !== targetDir && IGNORED_DIRS.has(base)) return;
      for (const child of fs.readdirSync(p)) {
        visit(path.join(p, child));
        if (hits.length >= 120) break;
      }
      return;
    }
    if (!stat.isFile() || stat.size > 512_000) return;
    let content: string;
    try {
      content = fs.readFileSync(p, 'utf8');
    } catch {
      return;
    }
    if (content.includes('\u0000')) return;
    const rel = path.relative(root, p);
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      if (regex.test(lines[i])) {
        hits.push(`${rel}:${i + 1}: ${lines[i].slice(0, 200)}`);
        if (hits.length >= 120) break;
      }
    }
  };

  visit(targetDir);
  return hits.length > 0 ? hits.join('\n') : 'No matches found.';
}

async function executeCodingTool(
  cwd: string,
  canWrite: boolean,
  name: string,
  args: Record<string, unknown>,
  abortSignal?: AbortSignal
): Promise<string> {
  const root = fs.realpathSync(cwd);

  if (name === 'list_files') {
    const target = resolveWorkspacePath(root, String(args.path || '.'));
    const maxDepth = Math.min(4, Math.max(1, Number(args.maxDepth) || 2));
    const list: string[] = [];
    walkDirectory(root, target, 1, maxDepth, list);
    return list.length > 0 ? list.join('\n') : '(empty directory)';
  }

  if (name === 'read_file') {
    const target = resolveWorkspacePath(root, String(args.path || ''));
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      return `Error: File not found: ${String(args.path)}`;
    }
    const raw = fs.readFileSync(target, 'utf8');
    const lines = raw.split(/\r?\n/);
    const start = Math.max(1, Number(args.startLine) || 1);
    const end = Math.min(lines.length, Number(args.endLine) || lines.length);
    const numbered = lines
      .slice(start - 1, end)
      .map((line, idx) => `${start + idx}: ${line}`)
      .join('\n');
    return numbered.length > MAX_FILE_READ_CHARS
      ? `${numbered.slice(0, MAX_FILE_READ_CHARS)}\n...(truncated)`
      : numbered;
  }

  if (name === 'search_files') {
    const target = resolveWorkspacePath(root, String(args.path || '.'));
    return searchWorkspaceFiles(root, target, String(args.pattern || ''));
  }

  if (!canWrite) {
    return `Error: Tool "${name}" is disabled in read_only permission mode.`;
  }

  if (name === 'write_file') {
    const target = resolveWorkspacePath(root, String(args.path || ''));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const content = String(args.content ?? '');
    fs.writeFileSync(target, content, 'utf8');
    return `Wrote ${content.length} chars to ${path.relative(root, target)}`;
  }

  if (name === 'edit_file') {
    const target = resolveWorkspacePath(root, String(args.path || ''));
    if (!fs.existsSync(target)) {
      return `Error: File not found: ${String(args.path)}`;
    }
    const existing = fs.readFileSync(target, 'utf8');
    const oldText = String(args.oldText ?? '');
    const newText = String(args.newText ?? '');
    if (!oldText || !existing.includes(oldText)) {
      return `Error: oldText was not found verbatim in ${String(args.path)}. Call read_file first to check exact lines.`;
    }
    const updated = existing.replace(oldText, () => newText);
    fs.writeFileSync(target, updated, 'utf8');
    return `Updated ${path.relative(root, target)}`;
  }

  if (name === 'run_command') {
    const cmd = String(args.command || '').trim();
    if (!cmd) return 'Error: empty command';
    return await new Promise<string>((resolve) => {
      const child = exec(
        cmd,
        {
          cwd: root,
          env: buildEnrichedEnv(),
          timeout: 30_000,
          maxBuffer: 2 * 1024 * 1024,
        },
        (err, stdout, stderr) => {
          const combined = [
            stdout ? stdout.trimEnd() : '',
            stderr ? `[stderr]\n${stderr.trimEnd()}` : '',
            err ? `[exit ${err.code ?? 'error'}] ${err.message}` : '[exit 0]',
          ]
            .filter(Boolean)
            .join('\n');
          resolve(
            combined.length > MAX_CMD_OUTPUT_CHARS
              ? `${combined.slice(0, MAX_CMD_OUTPUT_CHARS)}\n...(truncated)`
              : combined
          );
        }
      );
      if (abortSignal) {
        const onAbort = () => child.kill('SIGTERM');
        if (abortSignal.aborted) onAbort();
        else abortSignal.addEventListener('abort', onAbort, { once: true });
      }
    });
  }

  return `Error: Unknown tool "${name}"`;
}

interface StoredConversation {
  apiFormat: ApiWireFormat;
  messages: unknown[];
}

function loadSessionHistory(sessionId: string | null | undefined, apiFormat: ApiWireFormat): unknown[] {
  if (!sessionId || !sessionId.startsWith('cove-api-')) return [];
  const file = path.join(SESSION_DIR, `${sessionId.replace(/[^a-zA-Z0-9_-]/g, '')}.json`);
  try {
    if (!fs.existsSync(file)) return [];
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as StoredConversation;
    if (parsed.apiFormat !== apiFormat || !Array.isArray(parsed.messages)) return [];
    return parsed.messages.slice(-24);
  } catch {
    return [];
  }
}

function saveSessionHistory(sessionId: string, apiFormat: ApiWireFormat, messages: unknown[]): void {
  try {
    fs.mkdirSync(SESSION_DIR, { recursive: true });
    const file = path.join(SESSION_DIR, `${sessionId.replace(/[^a-zA-Z0-9_-]/g, '')}.json`);
    fs.writeFileSync(
      file,
      JSON.stringify({ apiFormat, messages: messages.slice(-30) }),
      { mode: 0o600 }
    );
  } catch {
    // non-fatal cache write failure
  }
}

export class ApiEngineAdapter implements CliAdapter {
  readonly type = 'api' as const;

  async checkHealth(engine: EngineConfig): Promise<AdapterHealthResult> {
    const conn = resolveApiConnection(engine);
    if (!conn.baseUrl) {
      return {
        status: 'missing',
        binaryPath: engine.binaryPath || 'https://api.anthropic.com',
        message: '尚未填写 API Base URL',
        fixHint: '请在引擎配置中填写 API 地址与密钥',
      };
    }
    try {
      new URL(conn.baseUrl);
    } catch {
      return {
        status: 'broken',
        binaryPath: conn.baseUrl,
        message: `无效的 API 地址: ${conn.baseUrl}`,
        fixHint: '请填写以 https:// 或 http:// 开头的完整接口地址',
      };
    }

    if (!conn.apiKey && !conn.isLocalEndpoint) {
      return {
        status: 'signedout',
        binaryPath: conn.baseUrl,
        version: conn.apiFormat === 'anthropic' ? 'Anthropic API' : 'OpenAI 兼容 API',
        message: conn.apiKeyEnv
          ? `未检测到环境变量 ${conn.apiKeyEnv}`
          : '尚未配置 API Key',
        fixHint: conn.apiKeyEnv
          ? `请设置环境变量 ${conn.apiKeyEnv} 或在编辑面板直接填入密钥`
          : '点击右侧「配置密钥」填入 API Key 后即可直接调用',
      };
    }

    return {
      status: 'ok',
      binaryPath: conn.baseUrl,
      version: conn.apiFormat === 'anthropic' ? 'Anthropic API' : 'OpenAI 兼容 API',
      message: `直连 ${conn.apiFormat === 'anthropic' ? 'Anthropic' : 'OpenAI 兼容'} 接口已就绪`,
    };
  }

  async run(options: AdapterRunOptions): Promise<string> {
    const conn = resolveApiConnection(options.engine);
    if (!conn.baseUrl) {
      throw new Error('直连 API 引擎尚未配置 Base URL');
    }
    if (!conn.apiKey && !conn.isLocalEndpoint) {
      throw new Error(`直连 API 引擎「${options.engine.name}」尚未配置 API Key`);
    }

    const effectivePerm: RolePermission =
      options.permissionPreset === 'read_only' ? 'read_only' : options.permission;
    const canWrite = effectivePerm !== 'read_only';
    const model =
      options.model && options.model !== 'default'
        ? options.model
        : options.engine.defaultModel;
    const tools = buildCodingTools(canWrite);

    const sessionId =
      options.resumeSessionId && options.resumeSessionId.startsWith('cove-api-')
        ? options.resumeSessionId
        : `cove-api-${randomUUID()}`;
    options.onEvent({ type: 'session_id', sessionId });

    const systemInstruction = [
      options.systemPrompt || 'You are a senior software engineering agent working inside a repository.',
      `Workspace root: ${options.cwd}`,
      canWrite
        ? 'You have tools to inspect, edit, create files, and run commands inside this isolated workspace. Always inspect relevant files before editing and verify changes.'
        : 'You are running in READ-ONLY mode. Use list_files, read_file, and search_files to inspect code and provide accurate engineering analysis.',
    ].join('\n\n');

    if (conn.apiFormat === 'anthropic') {
      return await this.runAnthropicLoop({
        conn,
        model,
        systemInstruction,
        tools,
        canWrite,
        sessionId,
        options,
      });
    }

    return await this.runOpenAiLoop({
      conn,
      model,
      systemInstruction,
      tools,
      canWrite,
      sessionId,
      options,
    });
  }

  private async runAnthropicLoop(ctx: {
    conn: ResolvedApiConnection;
    model: string;
    systemInstruction: string;
    tools: ToolDefinition[];
    canWrite: boolean;
    sessionId: string;
    options: AdapterRunOptions;
  }): Promise<string> {
    const endpoint = buildAnthropicEndpoint(ctx.conn.baseUrl);
    const history = loadSessionHistory(ctx.options.resumeSessionId, 'anthropic');
    const messages: Array<Record<string, unknown>> = [
      ...(history as Array<Record<string, unknown>>),
      { role: 'user', content: ctx.options.prompt },
    ];

    const anthropicTools = ctx.tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters,
    }));

    let finalText = '';

    for (let turn = 0; turn < MAX_TOOL_TURNS; turn++) {
      ctx.options.abortSignal?.throwIfAborted();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
      };
      if (ctx.conn.apiKey) {
        headers['x-api-key'] = ctx.conn.apiKey;
        headers.Authorization = `Bearer ${ctx.conn.apiKey}`;
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: ctx.model,
          max_tokens: 8192,
          system: ctx.systemInstruction,
          tools: anthropicTools,
          messages,
        }),
        signal: ctx.options.abortSignal,
      });

      const raw = await res.text();
      if (!res.ok) {
        const rl = detectRateLimitMessage(`${res.status} ${raw}`);
        if (res.status === 429 || rl.matched) {
          ctx.options.onEvent({
            type: 'rate_limit',
            message: raw.slice(0, 240),
            cooldownMs: rl.cooldownMs || 300_000,
          });
        }
        throw new Error(`Anthropic API HTTP ${res.status}: ${raw.slice(0, 320)}`);
      }

      const data = JSON.parse(raw) as {
        content?: Array<{
          type: string;
          text?: string;
          thinking?: string;
          id?: string;
          name?: string;
          input?: Record<string, unknown>;
        }>;
        usage?: {
          input_tokens?: number;
          cache_creation_input_tokens?: number;
          output_tokens?: number;
        };
      };

      if (data.usage) {
        ctx.options.onEvent({
          type: 'usage',
          inputTokens:
            (data.usage.input_tokens || 0) + (data.usage.cache_creation_input_tokens || 0),
          outputTokens: data.usage.output_tokens || 0,
        });
      }

      const blocks = Array.isArray(data.content) ? data.content : [];
      messages.push({ role: 'assistant', content: blocks });

      const toolUses: Array<{ id: string; name: string; input: Record<string, unknown> }> = [];
      for (const block of blocks) {
        if (block.type === 'thinking' && block.thinking) {
          ctx.options.onEvent({
            type: 'trace_step',
            kind: 'thinking',
            label: '思考过程',
            detail: block.thinking.slice(0, 400),
          });
        } else if (block.type === 'text' && block.text) {
          finalText += (finalText ? '\n' : '') + block.text;
          ctx.options.onEvent({ type: 'text_delta', delta: block.text });
        } else if (block.type === 'tool_use' && block.id && block.name) {
          toolUses.push({
            id: block.id,
            name: block.name,
            input: (block.input as Record<string, unknown>) || {},
          });
        }
      }

      if (toolUses.length === 0) {
        saveSessionHistory(ctx.sessionId, 'anthropic', messages);
        ctx.options.onEvent({ type: 'done', finalText });
        return finalText;
      }

      const toolResults: Array<Record<string, unknown>> = [];
      for (const call of toolUses) {
        const summaryArg =
          String(call.input.path || call.input.command || call.input.pattern || '').slice(0, 140);
        ctx.options.onEvent({
          type: 'trace_step',
          kind: 'tool',
          label: call.name,
          detail: summaryArg || JSON.stringify(call.input).slice(0, 160),
        });
        const output = await executeCodingTool(
          ctx.options.cwd,
          ctx.canWrite,
          call.name,
          call.input,
          ctx.options.abortSignal
        );
        ctx.options.onEvent({
          type: 'tool_output',
          toolName: call.name,
          rawOutput: output,
        });
        toolResults.push({
          type: 'tool_result',
          tool_use_id: call.id,
          content: output,
        });
      }

      messages.push({ role: 'user', content: toolResults });
    }

    saveSessionHistory(ctx.sessionId, 'anthropic', messages);
    ctx.options.onEvent({ type: 'done', finalText });
    return finalText || '已达单轮最大工具调用步数。';
  }

  private async runOpenAiLoop(ctx: {
    conn: ResolvedApiConnection;
    model: string;
    systemInstruction: string;
    tools: ToolDefinition[];
    canWrite: boolean;
    sessionId: string;
    options: AdapterRunOptions;
  }): Promise<string> {
    const endpoint = buildOpenAiEndpoint(ctx.conn.baseUrl);
    const history = loadSessionHistory(ctx.options.resumeSessionId, 'openai');
    const messages: Array<Record<string, unknown>> = [
      { role: 'system', content: ctx.systemInstruction },
      ...(history as Array<Record<string, unknown>>).filter((m) => m.role !== 'system'),
      { role: 'user', content: ctx.options.prompt },
    ];

    const openAiTools = ctx.tools.map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description,
        parameters: t.parameters,
      },
    }));

    let finalText = '';

    for (let turn = 0; turn < MAX_TOOL_TURNS; turn++) {
      ctx.options.abortSignal?.throwIfAborted();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (ctx.conn.apiKey) {
        headers.Authorization = `Bearer ${ctx.conn.apiKey}`;
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: ctx.model,
          messages,
          tools: openAiTools,
        }),
        signal: ctx.options.abortSignal,
      });

      const raw = await res.text();
      if (!res.ok) {
        const rl = detectRateLimitMessage(`${res.status} ${raw}`);
        if (res.status === 429 || rl.matched) {
          ctx.options.onEvent({
            type: 'rate_limit',
            message: raw.slice(0, 240),
            cooldownMs: rl.cooldownMs || 300_000,
          });
        }
        throw new Error(`OpenAI-compatible API HTTP ${res.status}: ${raw.slice(0, 320)}`);
      }

      const data = JSON.parse(raw) as {
        choices?: Array<{
          message?: {
            role?: string;
            content?: string | null;
            reasoning_content?: string | null;
            tool_calls?: Array<{
              id: string;
              type: string;
              function: { name: string; arguments: string };
            }>;
          };
        }>;
        usage?: {
          prompt_tokens?: number;
          completion_tokens?: number;
        };
      };

      if (data.usage) {
        ctx.options.onEvent({
          type: 'usage',
          inputTokens: data.usage.prompt_tokens || 0,
          outputTokens: data.usage.completion_tokens || 0,
        });
      }

      const assistantMsg = data.choices?.[0]?.message;
      if (!assistantMsg) {
        throw new Error('API 返回结果缺少 choices[0].message');
      }

      if (assistantMsg.reasoning_content) {
        ctx.options.onEvent({
          type: 'trace_step',
          kind: 'thinking',
          label: '思考过程',
          detail: assistantMsg.reasoning_content.slice(0, 400),
        });
      }

      if (assistantMsg.content) {
        finalText += (finalText ? '\n' : '') + assistantMsg.content;
        ctx.options.onEvent({ type: 'text_delta', delta: assistantMsg.content });
      }

      const toolCalls = assistantMsg.tool_calls || [];
      messages.push({
        role: 'assistant',
        content: assistantMsg.content ?? null,
        ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      });

      if (toolCalls.length === 0) {
        saveSessionHistory(
          ctx.sessionId,
          'openai',
          messages.filter((m) => m.role !== 'system')
        );
        ctx.options.onEvent({ type: 'done', finalText });
        return finalText;
      }

      for (const tc of toolCalls) {
        let parsedArgs: Record<string, unknown> = {};
        try {
          parsedArgs = JSON.parse(tc.function.arguments || '{}') as Record<string, unknown>;
        } catch {
          parsedArgs = {};
        }
        const summaryArg =
          String(parsedArgs.path || parsedArgs.command || parsedArgs.pattern || '').slice(0, 140);
        ctx.options.onEvent({
          type: 'trace_step',
          kind: 'tool',
          label: tc.function.name,
          detail: summaryArg || (tc.function.arguments || '').slice(0, 160),
        });
        const output = await executeCodingTool(
          ctx.options.cwd,
          ctx.canWrite,
          tc.function.name,
          parsedArgs,
          ctx.options.abortSignal
        );
        ctx.options.onEvent({
          type: 'tool_output',
          toolName: tc.function.name,
          rawOutput: output,
        });
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: output,
        });
      }
    }

    saveSessionHistory(
      ctx.sessionId,
      'openai',
      messages.filter((m) => m.role !== 'system')
    );
    ctx.options.onEvent({ type: 'done', finalText });
    return finalText || '已达单轮最大工具调用步数。';
  }
}
