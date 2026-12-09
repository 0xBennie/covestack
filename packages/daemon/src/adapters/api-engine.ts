import { exec } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ApiWireFormat, EngineConfig, RolePermission } from '@coveworker/shared';
import { buildEnrichedEnv } from '../config.js';
import {
  detectRateLimitMessage,
  resolveBinary,
  type AdapterHealthResult,
  type AdapterRunOptions,
  type CliAdapter,
} from './base.js';
import { ClaudeAdapter } from './claude.js';
import { CodexAdapter } from './codex.js';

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

interface ProviderCandidate {
  key: string;
  name: string;
  idPrefix: string;
  apiFormat: ApiWireFormat;
  baseUrl: string;
  defaultModels: string[];
  requireProbeVerify?: boolean;
}

const KNOWN_API_PROVIDERS: ProviderCandidate[] = [
  {
    key: 'anthropic',
    name: 'Claude API',
    idPrefix: 'claude-api',
    apiFormat: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    defaultModels: ['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-5'],
  },
  {
    key: 'openai',
    name: 'OpenAI API',
    idPrefix: 'openai-api',
    apiFormat: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    defaultModels: ['gpt-5.4', 'gpt-4.1', 'o3', 'gpt-4o'],
  },
  {
    key: 'deepseek',
    name: 'DeepSeek API',
    idPrefix: 'deepseek-api',
    apiFormat: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModels: ['deepseek-chat', 'deepseek-reasoner'],
  },
  {
    key: 'gemini',
    name: 'Gemini API',
    idPrefix: 'gemini-api',
    apiFormat: 'openai',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModels: ['gemini-2.5-pro', 'gemini-2.5-flash'],
  },
  {
    key: 'openrouter',
    name: 'OpenRouter API',
    idPrefix: 'openrouter-api',
    apiFormat: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModels: [
      'anthropic/claude-sonnet-4.6',
      'openai/gpt-5.4',
      'deepseek/deepseek-chat-v3',
      'google/gemini-2.5-pro',
    ],
    requireProbeVerify: true,
  },
  {
    key: 'moonshot',
    name: 'Kimi API',
    idPrefix: 'kimi-api',
    apiFormat: 'openai',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModels: ['kimi-k2-0905-preview', 'moonshot-v1-128k'],
  },
  {
    key: 'dashscope',
    name: 'Qwen API',
    idPrefix: 'qwen-api',
    apiFormat: 'openai',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModels: ['qwen3-coder-plus', 'qwen-max', 'qwen-plus'],
  },
  {
    key: 'siliconflow',
    name: 'SiliconFlow API',
    idPrefix: 'siliconflow-api',
    apiFormat: 'openai',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModels: ['deepseek-ai/DeepSeek-V3', 'deepseek-ai/DeepSeek-R1', 'Qwen/Qwen3-Coder-480B-A35B-Instruct'],
  },
  {
    key: 'zhipu',
    name: 'GLM API',
    idPrefix: 'glm-api',
    apiFormat: 'openai',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModels: ['glm-4.6', 'glm-4.5', 'glm-4-plus'],
  },
  {
    key: 'xai',
    name: 'xAI Grok API',
    idPrefix: 'xai-api',
    apiFormat: 'openai',
    baseUrl: 'https://api.x.ai/v1',
    defaultModels: ['grok-4', 'grok-3'],
  },
  {
    key: 'groq',
    name: 'Groq API',
    idPrefix: 'groq-api',
    apiFormat: 'openai',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModels: ['llama-3.3-70b-versatile'],
  },
];

const NON_CHAT_MODEL_RE =
  /(embed|tts|whisper|dall-e|moderation|audio|realtime|transcribe|imagen|veo|babbage|davinci|aqa|rerank|speech)/i;

function scoreCodingModel(id: string): number {
  const s = id.toLowerCase();
  let score = 0;
  if (/claude-(?:sonnet-4-6|4-6-sonnet|3-7-sonnet|sonnet-4|3-5-sonnet)/.test(s)) score += 120;
  else if (/claude-(?:opus-4-6|opus-4)/.test(s)) score += 112;
  else if (/claude/.test(s)) score += 85;
  if (/gpt-5(?:\.\d+)?(?!-nano|-mini)/.test(s)) score += 118;
  else if (/gpt-4\.1(?!-nano|-mini)/.test(s)) score += 110;
  else if (/(?:^|\/)o3(?:$|-)|(?:^|\/)o4-mini/.test(s)) score += 106;
  else if (/gpt-4o(?!-mini)/.test(s)) score += 98;
  else if (/gpt-/.test(s)) score += 75;
  if (/gemini-2\.5-pro|gemini-3/.test(s)) score += 115;
  else if (/gemini-2\.5-flash/.test(s)) score += 102;
  else if (/gemini/.test(s)) score += 78;
  if (/deepseek-chat|deepseek-v3/.test(s)) score += 114;
  else if (/deepseek-reasoner|deepseek-r1/.test(s)) score += 105;
  if (/coder/.test(s)) score += 95;
  if (/kimi-k2/.test(s)) score += 100;
  if (/glm-4\.[56]/.test(s)) score += 96;
  if (/grok-[34]/.test(s)) score += 96;
  if (/preview|exp|vision|free/.test(s)) score -= 6;
  if (/\d{8}$/.test(s)) score -= 4;
  return score;
}

function rankCodingModels(rawIds: string[], fallbacks: string[]): string[] {
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawIds) {
    const id = String(raw || '')
      .trim()
      .replace(/^models\//i, '');
    if (!id || NON_CHAT_MODEL_RE.test(id)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    cleaned.push(id);
  }
  if (cleaned.length === 0) return fallbacks;
  cleaned.sort((a, b) => scoreCodingModel(b) - scoreCodingModel(a) || a.localeCompare(b));
  return cleaned.slice(0, 16);
}

function buildModelsEndpoint(baseUrl: string, apiFormat: ApiWireFormat): string {
  const clean = baseUrl.replace(/\/+$/, '');
  if (clean.endsWith('/models')) return clean;
  if (apiFormat === 'anthropic') {
    if (clean.endsWith('/v1')) return `${clean}/models`;
    return `${clean}/v1/models`;
  }
  if (/\/v\d+(?:beta)?(?:\/openai)?$/i.test(clean)) return `${clean}/models`;
  return `${clean}/v1/models`;
}

function normalizeCustomBaseUrl(raw: string): string {
  let clean = raw.trim().replace(/^["']+|["']+$/g, '');
  if (!clean) return '';
  if (!/^https?:\/\//i.test(clean)) {
    const isLocal = /^(?:localhost|127\.0\.0\.1|0\.0\.0\.0)(?::|\/|$)/i.test(clean);
    clean = `${isLocal ? 'http' : 'https'}://${clean}`;
  }
  clean = clean
    .replace(/\/+$/, '')
    .replace(/\/v1\/chat\/completions$/i, '/v1')
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/v1\/messages$/i, '')
    .replace(/\/messages$/i, '');
  return clean;
}

async function fetchModelsList(
  baseUrl: string,
  apiFormat: ApiWireFormat,
  apiKey: string
): Promise<{ ok: boolean; status: number; models: string[]; latencyMs: number }> {
  const started = Date.now();
  const endpoint = buildModelsEndpoint(baseUrl, apiFormat);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7_500);
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
      headers['x-api-key'] = apiKey;
    }
    if (apiFormat === 'anthropic') {
      headers['anthropic-version'] = '2023-06-01';
    }
    const res = await fetch(endpoint, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    const latencyMs = Date.now() - started;
    if (!res.ok) {
      return { ok: false, status: res.status, models: [], latencyMs };
    }
    const json = (await res.json()) as {
      data?: Array<{ id?: string; name?: string }>;
      models?: Array<{ id?: string; name?: string }>;
    };
    const list = Array.isArray(json.data)
      ? json.data
      : Array.isArray(json.models)
        ? json.models
        : [];
    const ids = list
      .map((item) => item?.id || item?.name || '')
      .filter((x): x is string => Boolean(x));
    return { ok: true, status: res.status, models: ids, latencyMs };
  } catch {
    return { ok: false, status: 0, models: [], latencyMs: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

export interface AutoDiscoveredApiResult {
  ok: boolean;
  needBaseUrl?: boolean;
  providerKey?: string;
  providerName?: string;
  idPrefix?: string;
  apiFormat?: ApiWireFormat;
  baseUrl?: string;
  apiKey?: string;
  defaultModel?: string;
  availableModels?: string[];
  latencyMs: number;
  message: string;
}

export async function autoDiscoverApiConnection(input: {
  apiKey: string;
  baseUrl?: string;
}): Promise<AutoDiscoveredApiResult> {
  const started = Date.now();
  let rawKey = (input.apiKey || '').trim().replace(/^["']+|["']+$/g, '');
  let rawUrl = (input.baseUrl || '').trim();

  // Support pasting "https://my-relay.example.com sk-xxxx" together in the single input box
  if (!rawUrl && /\s+/.test(rawKey)) {
    const tokens = rawKey.split(/\s+/).filter(Boolean);
    const urlTok = tokens.find((t) => /^https?:\/\//i.test(t));
    const keyTok = tokens.find((t) => t !== urlTok && !/^bearer$/i.test(t));
    if (urlTok && keyTok) {
      rawUrl = urlTok;
      rawKey = keyTok;
    }
  }
  rawKey = rawKey.replace(/^Bearer\s+/i, '').trim();

  const customUrl = normalizeCustomBaseUrl(rawUrl);
  let isLocalCustom = false;
  if (customUrl) {
    try {
      const u = new URL(customUrl);
      isLocalCustom = ['localhost', '127.0.0.1', '::1'].includes(u.hostname.toLowerCase());
    } catch {
      return {
        ok: false,
        needBaseUrl: true,
        latencyMs: Date.now() - started,
        message: '接口地址格式无效，请检查 http(s):// 地址',
      };
    }
  }

  if (!rawKey && !isLocalCustom) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      message: '请先粘贴 API Key',
    };
  }

  const probeCandidate = async (cand: ProviderCandidate): Promise<AutoDiscoveredApiResult> => {
    // OpenRouter's /models is public without auth, so verify key via /auth/key first
    if (cand.key === 'openrouter' && rawKey) {
      try {
        const authRes = await fetch(`${cand.baseUrl.replace(/\/+$/, '')}/auth/key`, {
          headers: { Authorization: `Bearer ${rawKey}` },
          signal: AbortSignal.timeout(6_500),
        });
        if (!authRes.ok) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            message: `OpenRouter 密钥校验未通过 (HTTP ${authRes.status})`,
          };
        }
      } catch {
        return {
          ok: false,
          latencyMs: Date.now() - started,
          message: '连接 OpenRouter 超时，请检查网络',
        };
      }
    }

    const listRes = await fetchModelsList(cand.baseUrl, cand.apiFormat, rawKey);
    if (listRes.ok && listRes.models.length > 0) {
      const ranked = rankCodingModels(listRes.models, cand.defaultModels);
      const chosenDefault = ranked[0] || cand.defaultModels[0];
      if (cand.requireProbeVerify && cand.key !== 'openrouter') {
        const verify = await probeApiConnection({
          apiFormat: cand.apiFormat,
          baseUrl: cand.baseUrl,
          apiKey: rawKey,
          model: chosenDefault,
        });
        if (!verify.ok) {
          return { ok: false, latencyMs: verify.latencyMs, message: verify.message };
        }
      }
      return {
        ok: true,
        providerKey: cand.key,
        providerName: cand.name,
        idPrefix: cand.idPrefix,
        apiFormat: cand.apiFormat,
        baseUrl: cand.baseUrl,
        apiKey: rawKey,
        defaultModel: chosenDefault,
        availableModels: ranked,
        latencyMs: listRes.latencyMs,
        message: `已自动识别 ${cand.name}（共 ${ranked.length} 个可用模型）`,
      };
    }

    // Fallback when endpoint blocks GET /models (e.g. strict Anthropic or custom relays)
    for (const model of cand.defaultModels.slice(0, 2)) {
      const probe = await probeApiConnection({
        apiFormat: cand.apiFormat,
        baseUrl: cand.baseUrl,
        apiKey: rawKey,
        model,
      });
      if (probe.ok) {
        return {
          ok: true,
          providerKey: cand.key,
          providerName: cand.name,
          idPrefix: cand.idPrefix,
          apiFormat: cand.apiFormat,
          baseUrl: cand.baseUrl,
          apiKey: rawKey,
          defaultModel: model,
          availableModels: cand.defaultModels,
          latencyMs: probe.latencyMs,
          message: `已连接 ${cand.name} (${probe.latencyMs}ms)`,
        };
      }
      if (probe.message.includes('HTTP 401') || probe.message.includes('HTTP 403')) {
        return { ok: false, latencyMs: probe.latencyMs, message: probe.message };
      }
    }

    return {
      ok: false,
      latencyMs: Date.now() - started,
      message: listRes.status
        ? `${cand.name} 返回 HTTP ${listRes.status}`
        : `无法连接 ${cand.name}`,
    };
  };

  // 1. Custom Base URL provided: auto-detect wire format & models against that URL
  if (customUrl) {
    const matchedKnown = KNOWN_API_PROVIDERS.find((p) =>
      customUrl.toLowerCase().includes(new URL(p.baseUrl).hostname.toLowerCase())
    );
    const hostLabel = (() => {
      try {
        return new URL(customUrl).hostname.replace(/^api\./i, '');
      } catch {
        return 'Custom';
      }
    })();
    const preferAnthropic =
      /^sk-ant-/i.test(rawKey) || /anthropic/i.test(customUrl);
    const formats: ApiWireFormat[] = preferAnthropic
      ? ['anthropic', 'openai']
      : ['openai', 'anthropic'];

    let lastErr = '未能连接该接口地址，请检查地址与密钥是否正确';
    for (const fmt of formats) {
      const defaults =
        fmt === 'anthropic'
          ? ['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-5']
          : matchedKnown?.defaultModels || ['claude-sonnet-4-6', 'gpt-5.4', 'deepseek-chat'];
      const cand: ProviderCandidate = {
        key: matchedKnown?.key || 'custom',
        name: matchedKnown?.name || `${hostLabel} API`,
        idPrefix:
          matchedKnown?.idPrefix ||
          `${hostLabel.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 20) || 'custom'}-api`,
        apiFormat: fmt,
        baseUrl: customUrl,
        defaultModels: defaults,
      };
      const res = await probeCandidate(cand);
      if (res.ok) return res;
      lastErr = res.message;
    }
    return {
      ok: false,
      needBaseUrl: true,
      latencyMs: Date.now() - started,
      message: lastErr,
    };
  }

  // 2. Pure 1-paste API Key: match deterministic key prefixes first
  const byKey = (k: string) => KNOWN_API_PROVIDERS.find((p) => p.key === k)!;
  if (/^sk-ant-/i.test(rawKey)) {
    const res = await probeCandidate(byKey('anthropic'));
    return res.ok
      ? res
      : {
          ...res,
          needBaseUrl: false,
          message: `Anthropic 密钥校验未通过：${res.message}`,
        };
  }
  if (/^AIza[0-9A-Za-z_-]{16,}/.test(rawKey)) {
    const res = await probeCandidate(byKey('gemini'));
    return res.ok
      ? res
      : {
          ...res,
          needBaseUrl: false,
          message: `Google Gemini 密钥校验未通过：${res.message}`,
        };
  }
  if (/^sk-or-/i.test(rawKey)) {
    const res = await probeCandidate(byKey('openrouter'));
    return res.ok ? res : { ...res, needBaseUrl: false };
  }
  if (/^xai-/i.test(rawKey)) {
    const res = await probeCandidate(byKey('xai'));
    return res.ok ? res : { ...res, needBaseUrl: false };
  }
  if (/^gsk_/i.test(rawKey)) {
    const res = await probeCandidate(byKey('groq'));
    return res.ok ? res : { ...res, needBaseUrl: false };
  }
  if (/^sk-(?:proj|svcacct)-/i.test(rawKey)) {
    const res = await probeCandidate(byKey('openai'));
    return res.ok
      ? res
      : {
          ...res,
          needBaseUrl: true,
          message: `OpenAI 官方接口校验未通过（${res.message}）；若为中转站 Key 请填写中转地址`,
        };
  }

  // 3. Generic sk-... or unprefixed token: probe official providers concurrently!
  const parallelCandidates = [
    byKey('deepseek'),
    byKey('openai'),
    byKey('moonshot'),
    byKey('dashscope'),
    byKey('siliconflow'),
    byKey('zhipu'),
    byKey('anthropic'),
  ];
  const results = await Promise.all(parallelCandidates.map((c) => probeCandidate(c)));
  const hit = results.find((r) => r.ok);
  if (hit) return hit;

  return {
    ok: false,
    needBaseUrl: true,
    latencyMs: Date.now() - started,
    message: '官方接口未能识别该 Key；若来自第三方中转站，请在下方补充中转站地址后再点连接',
  };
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

export function normalizeAnthropicCliBaseUrl(rawUrl: string): string {
  return rawUrl
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/v1\/messages$/i, '')
    .replace(/\/messages$/i, '')
    .replace(/\/v1$/i, '');
}

export function normalizeOpenAiCliBaseUrl(rawUrl: string): string {
  const clean = rawUrl
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/chat\/completions$/i, '');
  if (/\/v\d+(?:beta)?(?:\/openai)?$/i.test(clean)) return clean;
  return `${clean}/v1`;
}

export function resolveNativeCliForApiEngine(
  engine: EngineConfig,
  conn: ResolvedApiConnection
): { kind: 'claude' | 'codex'; binary: string } | null {
  const env = engine.envVars || {};
  if (env.COVE_PEER_AGENT === '1') return null;
  const mode = (env.COVE_API_HARNESS || '').trim().toLowerCase();
  if (mode === 'builtin') return null;
  // Auto-enable native CLI harness on real remote cloud APIs when not explicitly set to 'builtin';
  // keep loopback mock endpoints on builtin unless explicitly set to 'native_cli'.
  if (mode !== 'native_cli' && conn.isLocalEndpoint) return null;

  if (conn.apiFormat === 'anthropic') {
    const bin = resolveBinary(env.COVE_API_CLI_BIN || 'claude', env);
    return bin ? { kind: 'claude', binary: bin } : null;
  }

  const codexBin = resolveBinary(env.COVE_API_CLI_BIN || 'codex', env);
  if (codexBin) {
    return { kind: 'codex', binary: codexBin };
  }
  return null;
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

    const nativeCli = resolveNativeCliForApiEngine(engine, conn);
    if (nativeCli) {
      return {
        status: 'ok',
        binaryPath: conn.baseUrl,
        version:
          nativeCli.kind === 'claude' ? 'Claude 原生 Harness' : 'Codex 原生 Harness',
        message: `已启用 ${nativeCli.kind === 'claude' ? 'Claude Code' : 'Codex'} 原生 CLI Harness 承载 API`,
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

    const model =
      options.model && options.model !== 'default'
        ? options.model
        : options.engine.defaultModel;

    // Seamless non-conflicting Native CLI Harness delegation when enabled ('COVE_API_HARNESS=native_cli')
    const nativeCli = resolveNativeCliForApiEngine(options.engine, conn);
    if (nativeCli?.kind === 'claude') {
      const cliBaseUrl = normalizeAnthropicCliBaseUrl(conn.baseUrl);
      const claudeEngine: EngineConfig = {
        ...options.engine,
        type: 'claude',
        binaryPath: nativeCli.binary,
        envVars: {
          ...(options.engine.envVars || {}),
          ANTHROPIC_BASE_URL: cliBaseUrl,
          ...(conn.apiKey
            ? {
                ANTHROPIC_API_KEY: conn.apiKey,
                ANTHROPIC_AUTH_TOKEN: conn.apiKey,
              }
            : {}),
        },
      };
      const resumeId =
        options.resumeSessionId && !options.resumeSessionId.startsWith('cove-api-')
          ? options.resumeSessionId
          : null;
      return await new ClaudeAdapter().run({
        ...options,
        engine: claudeEngine,
        model,
        resumeSessionId: resumeId,
        extraCliFlags: [...(options.extraCliFlags || []), '--bare'],
      });
    }

    if (nativeCli?.kind === 'codex') {
      const cliBaseUrl = normalizeOpenAiCliBaseUrl(conn.baseUrl);
      const codexProfileDir = path.join(
        os.tmpdir(),
        'coveworker-api-codex-homes',
        options.engine.id.replace(/[^a-zA-Z0-9_-]/g, '_')
      );
      fs.mkdirSync(codexProfileDir, { recursive: true, mode: 0o700 });
      const codexEngine: EngineConfig = {
        ...options.engine,
        type: 'codex',
        binaryPath: nativeCli.binary,
        envVars: {
          ...(options.engine.envVars || {}),
          CODEX_HOME: codexProfileDir,
          COVE_CUSTOM_OPENAI_KEY: conn.apiKey || 'local',
          OPENAI_API_KEY: conn.apiKey || 'local',
          OPENAI_BASE_URL: cliBaseUrl,
        },
      };
      const resumeId =
        options.resumeSessionId && !options.resumeSessionId.startsWith('cove-api-')
          ? options.resumeSessionId
          : null;
      return await new CodexAdapter().run({
        ...options,
        engine: codexEngine,
        model,
        resumeSessionId: resumeId,
        extraCliFlags: [
          ...(options.extraCliFlags || []),
          '-c',
          'model_provider="cove_api"',
          '-c',
          'model_providers.cove_api.name="CoveAPI"',
          '-c',
          `model_providers.cove_api.base_url=${JSON.stringify(cliBaseUrl)}`,
          '-c',
          'model_providers.cove_api.env_key="COVE_CUSTOM_OPENAI_KEY"',
          '-c',
          'model_providers.cove_api.wire_api="chat"',
        ],
      });
    }

    const effectivePerm: RolePermission =
      options.permissionPreset === 'read_only' ? 'read_only' : options.permission;
    const canWrite = effectivePerm !== 'read_only';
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

  private resolveAnthropicThinkingConfig(
    model: string,
    rawEffort: string | undefined
  ): { maxTokens: number; thinking: { type: 'enabled'; budget_tokens: number } } | null {
  const eff = (rawEffort || '').trim().toLowerCase();
  if (!eff) return null;
  const lower = model.toLowerCase();
  const core = lower.includes('/') ? lower.slice(lower.lastIndexOf('/') + 1) : lower;
  if (
    core.includes('haiku') ||
    !/^claude-(?:3-7-sonnet|sonnet-[456]|opus-[456]|fable-[456])/i.test(core)
  ) {
    return null;
  }
  const budget =
    eff === 'low'
      ? 2048
      : eff === 'medium'
        ? 6144
        : eff === 'high'
          ? 16000
          : 24576;
  return {
    maxTokens: Math.max(16384, budget + 8192),
    thinking: { type: 'enabled', budget_tokens: budget },
  };
}

  private resolveOpenAiReasoningEffort(
    model: string,
    rawEffort: string | undefined
  ): string | null {
  const eff = (rawEffort || '').trim().toLowerCase();
  if (!eff) return null;
  const lower = model.toLowerCase();
  const core = lower.includes('/') ? lower.slice(lower.lastIndexOf('/') + 1) : lower;
  if (
    /(?:chat|audio|realtime|transcribe|tts|image|embedding|moderation|search-api)/i.test(core) ||
    !/^(?:o[134](?:$|-)|gpt-[56]|gemini-(?:2\.5|3|4))/i.test(core)
  ) {
    return null;
  }
  if (eff === 'low') return 'low';
  if (eff === 'medium') return 'medium';
  if (eff === 'high') return 'high';
  if (eff === 'xhigh' || eff === 'max' || eff === 'ultra') {
    return /^gpt-(?:5\.[234]|6)(?!.*(?:mini|nano))/i.test(core) ? 'xhigh' : 'high';
  }
  return null;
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
    const requestedEffort = ctx.options.effort || ctx.options.engine.defaultEffort;
    let thinkingCfg = this.resolveAnthropicThinkingConfig(ctx.model, requestedEffort);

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

      const sendRequest = (withThinking: typeof thinkingCfg) =>
        fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: ctx.model,
            max_tokens: withThinking ? withThinking.maxTokens : 8192,
            ...(withThinking ? { thinking: withThinking.thinking } : {}),
            system: ctx.systemInstruction,
            tools: anthropicTools,
            messages,
          }),
          signal: ctx.options.abortSignal,
        });

      let res = await sendRequest(thinkingCfg);
      let raw = await res.text();
      if (
        !res.ok &&
        thinkingCfg &&
        (res.status === 400 || res.status === 422) &&
        /thinking|budget_tokens|max_tokens/i.test(raw)
      ) {
        thinkingCfg = null;
        res = await sendRequest(null);
        raw = await res.text();
      }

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
    const requestedEffort = ctx.options.effort || ctx.options.engine.defaultEffort;
    let openAiEffort = this.resolveOpenAiReasoningEffort(ctx.model, requestedEffort);

    for (let turn = 0; turn < MAX_TOOL_TURNS; turn++) {
      ctx.options.abortSignal?.throwIfAborted();
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (ctx.conn.apiKey) {
        headers.Authorization = `Bearer ${ctx.conn.apiKey}`;
      }

      const sendOpenAiRequest = (effortParam: string | null) =>
        fetch(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: ctx.model,
            messages,
            tools: openAiTools,
            ...(effortParam ? { reasoning_effort: effortParam } : {}),
          }),
          signal: ctx.options.abortSignal,
        });

      let res = await sendOpenAiRequest(openAiEffort);
      let raw = await res.text();
      if (
        !res.ok &&
        openAiEffort &&
        (res.status === 400 || res.status === 422) &&
        /reasoning_effort|reasoning/i.test(raw)
      ) {
        if (openAiEffort === 'xhigh') {
          openAiEffort = 'high';
          res = await sendOpenAiRequest(openAiEffort);
          raw = await res.text();
        }
        if (!res.ok && (res.status === 400 || res.status === 422)) {
          openAiEffort = null;
          res = await sendOpenAiRequest(null);
          raw = await res.text();
        }
      }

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
