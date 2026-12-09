import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { EngineConfig, EngineType, ServerWsEvent } from '@coveworker/shared';
import { mapEngineRow, type DbHandle } from '../db/database.js';
import { runQuickProbe, type CliAdapter } from './base.js';
import { ApiEngineAdapter, sanitizeEnginesForClient } from './api-engine.js';
import { ClaudeAdapter } from './claude.js';
import { CodexAdapter } from './codex.js';
import { GeminiAdapter } from './gemini.js';
import { GenericCliAdapter } from './generic.js';
import { MockAdapter } from './mock.js';

const CANONICAL_EFFORT_ORDER = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const AGY_SUFFIX_RE = /^(.*)-(low|medium|high|xhigh|max|ultra)$/i;

interface CodexModelsCacheSnapshot {
  mtimeMs: number;
  models: string[];
  effortsByModel: Record<string, string[]>;
}

let codexCacheMemo: CodexModelsCacheSnapshot | null = null;
const agyModelsMemo = new Map<string, { fetchedAt: number; models: string[] }>();

function sortEfforts(efforts: Iterable<string>): string[] {
  const unique = Array.from(
    new Set(
      Array.from(efforts)
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
    )
  );
  return unique.sort((a, b) => {
    const ia = CANONICAL_EFFORT_ORDER.indexOf(a);
    const ib = CANONICAL_EFFORT_ORDER.indexOf(b);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return a.localeCompare(b);
  });
}

function readCodexModelsCache(): CodexModelsCacheSnapshot {
  const cachePath = path.join(os.homedir(), '.codex', 'models_cache.json');
  try {
    const stat = fs.statSync(cachePath);
    if (codexCacheMemo && codexCacheMemo.mtimeMs === stat.mtimeMs) {
      return codexCacheMemo;
    }
    const raw = JSON.parse(fs.readFileSync(cachePath, 'utf8')) as {
      models?: Array<{
        slug?: string;
        id?: string;
        supported_reasoning_levels?: Array<{ effort?: string } | string>;
        reasoning_efforts?: Array<{ effort?: string } | string>;
      }>;
    };
    const models: string[] = [];
    const effortsByModel: Record<string, string[]> = {};
    for (const m of raw.models ?? []) {
      const slug = (m.slug || m.id || '').trim();
      if (!slug) continue;
      models.push(slug);
      const rawLevels = m.supported_reasoning_levels || m.reasoning_efforts || [];
      const extracted = rawLevels
        .map((lvl) => (typeof lvl === 'string' ? lvl : lvl?.effort || ''))
        .filter(Boolean);
      if (extracted.length > 0) {
        effortsByModel[slug] = sortEfforts(extracted);
      }
    }
    codexCacheMemo = { mtimeMs: stat.mtimeMs, models, effortsByModel };
    return codexCacheMemo;
  } catch {
    return { mtimeMs: 0, models: [], effortsByModel: {} };
  }
}

async function discoverAgyCliModels(
  binaryPath: string | undefined,
  envVars?: Record<string, string>
): Promise<string[]> {
  if (!binaryPath) return [];
  const base = path.basename(binaryPath).toLowerCase();
  if (base !== 'agy') return [];

  const cached = agyModelsMemo.get(binaryPath);
  if (cached && Date.now() - cached.fetchedAt < 5 * 60_000) {
    return cached.models;
  }

  try {
    const probe = await runQuickProbe(binaryPath, ['models'], envVars, 4500);
    if (probe.exitCode !== 0 || !probe.stdout) return cached?.models || [];
    const parsed: string[] = [];
    for (const line of probe.stdout.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || /^fetching\b/i.test(trimmed)) continue;
      const firstCol = trimmed.split(/\s+/)[0]?.trim();
      if (firstCol && /^[a-z0-9][a-z0-9._-]*$/i.test(firstCol)) {
        parsed.push(firstCol);
      }
    }
    if (parsed.length > 0) {
      agyModelsMemo.set(binaryPath, { fetchedAt: Date.now(), models: parsed });
      return parsed;
    }
  } catch {
    // ignore probe failure
  }
  return cached?.models || [];
}

export function inferModelEffortsForApiOrCli(
  effectiveType: EngineType,
  model: string,
  allSiblingModels: string[],
  codexEffortsByModel: Record<string, string[]>,
  argsTemplate?: string | null
): string[] {
  const m = model.trim();
  const lower = m.toLowerCase();
  const core = lower.includes('/') ? lower.slice(lower.lastIndexOf('/') + 1) : lower;

  if (!core || core === 'auto' || core === 'default') {
    return [];
  }

  // 1. Codex CLI: exact per-model levels from ~/.codex/models_cache.json
  if (effectiveType === 'codex') {
    if (codexEffortsByModel[m]?.length) {
      return codexEffortsByModel[m];
    }
    if (/(?:luna|reserve|review)/i.test(core)) {
      return ['low', 'medium', 'high', 'xhigh', 'max'];
    }
    return ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
  }

  // 2. Antigravity / Gemini CLI
  if (effectiveType === 'gemini') {
    const suffixMatch = m.match(AGY_SUFFIX_RE);
    if (suffixMatch) {
      const stemLower = suffixMatch[1].toLowerCase();
      const siblingEfforts: string[] = [];
      for (const sib of allSiblingModels) {
        const sm = sib.match(AGY_SUFFIX_RE);
        if (sm && sm[1].toLowerCase() === stemLower) {
          siblingEfforts.push(sm[2].toLowerCase());
        }
      }
      return siblingEfforts.length > 1
        ? sortEfforts(siblingEfforts)
        : ['low', 'medium', 'high'];
    }
    if (core.includes('orchestrator')) {
      // agy rejects `--effort` on orchestrator models ("--effort is not supported for model ...")
      return [];
    }
    if (/^gemini-(?:2\.5|3|4)/i.test(core)) {
      return ['low', 'medium', 'high'];
    }
    return [];
  }

  // 3. Claude Code CLI (--effort low|medium|high|xhigh|max)
  if (effectiveType === 'claude') {
    if (core.includes('haiku') || /^claude-3-5-/i.test(core) || /^claude-3-(?:opus|sonnet)/i.test(core)) {
      return [];
    }
    if (core.includes('opus') || core.includes('fable')) {
      return ['low', 'medium', 'high', 'xhigh', 'max'];
    }
    return ['low', 'medium', 'high', 'xhigh'];
  }

  // 4. Generic / Mock CLI: only expose effort when argsTemplate actually wires {{effort}}
  if (effectiveType === 'generic' || effectiveType === 'mock') {
    if (effectiveType === 'generic' && argsTemplate && argsTemplate.includes('{{effort}}')) {
      return ['low', 'medium', 'high'];
    }
    return [];
  }

  // 5. Direct API (OpenAI / Anthropic / Gemini / DeepSeek / OpenRouter / Relay)
  if (
    core.includes('haiku') ||
    core.includes('search-api') ||
    /^claude-3-5-/i.test(core) ||
    /^claude-3-(?:opus|sonnet)/i.test(core) ||
    /^gpt-(?:3\.5|4o|4-turbo|4\.1|4\.5)/i.test(core) ||
    /^chatgpt-4o/i.test(core) ||
    /^deepseek-(?:chat|v2|v3|coder)/i.test(core) ||
    /^deepseek-(?:reasoner|r1)/i.test(core) ||
    /^qwq/i.test(core)
  ) {
    // Either non-reasoning chat model or fixed-CoT model without configurable effort parameter
    return [];
  }

  if (/^claude-(?:opus|fable)-[456]/i.test(core)) {
    return ['low', 'medium', 'high', 'max'];
  }
  if (/^claude-(?:3-7-sonnet|sonnet-[456])/i.test(core)) {
    return ['low', 'medium', 'high'];
  }
  if (/^gpt-(?:5\.[234]|6)(?!.*(?:mini|nano|chat))/i.test(core)) {
    return ['low', 'medium', 'high', 'xhigh'];
  }
  if (/^(?:o[134](?:$|-)|gpt-[56])/i.test(core)) {
    return ['low', 'medium', 'high'];
  }
  if (/^gemini-(?:2\.5|3|4)/i.test(core)) {
    return ['low', 'medium', 'high'];
  }

  return [];
}

function discoverLocalEngineModels(engine: EngineConfig, extraDiscovered: string[] = []): string[] {
  const discovered = new Set<string>(engine.availableModels);
  for (const m of extraDiscovered) {
    if (m) discovered.add(m);
  }
  const home = os.homedir();

  if (engine.id === 'codex' || engine.type === 'codex') {
    const codexSnap = readCodexModelsCache();
    for (const slug of codexSnap.models) {
      discovered.add(slug);
    }
  }

  if (engine.id === 'gemini' || engine.type === 'gemini') {
    const cachedAgy = agyModelsMemo.get(engine.binaryPath);
    if (cachedAgy) {
      for (const m of cachedAgy.models) discovered.add(m);
    }
  }

  if (engine.id === 'dsh') {
    const patchPaths = [
      path.join(home, '.dsh', 'profiles', 'headless', 'cordis.patch.yml'),
      path.join(home, '.dsh', 'profiles', 'desktop', 'cordis.patch.yml'),
    ];
    for (const ymlPath of patchPaths) {
      try {
        if (!fs.existsSync(ymlPath)) continue;
        const text = fs.readFileSync(ymlPath, 'utf8');
        let inModelsBlock = false;
        let modelsIndent = 0;
        for (const line of text.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith('#')) continue;
          const indent = line.length - line.trimStart().length;

          if (trimmed === 'models:') {
            inModelsBlock = true;
            modelsIndent = indent;
            continue;
          }
          if (inModelsBlock) {
            if (indent <= modelsIndent) {
              inModelsBlock = false;
            } else {
              const idMatch = trimmed.match(/^-\s*id:\s*["']?([^"'\s#]+)["']?/);
              if (idMatch?.[1]) {
                discovered.add(idMatch[1].trim());
              }
            }
          }
          const defaultModelMatch = trimmed.match(/^model:\s*["']?([^"'\s#]+)["']?$/);
          if (defaultModelMatch?.[1]) {
            discovered.add(defaultModelMatch[1].trim());
          }
        }
      } catch {
        // ignore unreadable patch file
      }
    }
  }

  return Array.from(discovered);
}

export function enrichEngineCapabilities(engine: EngineConfig): EngineConfig {
  const peerType = engine.envVars?.COVE_PEER_ENGINE_TYPE as EngineType | undefined;
  const effectiveType: EngineType = peerType || engine.type;
  const codexSnap =
    effectiveType === 'codex' ? readCodexModelsCache() : { mtimeMs: 0, models: [], effortsByModel: {} };

  const mergedModels =
    engine.type === 'codex' || engine.type === 'gemini' || engine.id === 'dsh'
      ? discoverLocalEngineModels(engine)
      : engine.availableModels;

  const modelEfforts: Record<string, string[]> = {};
  const unionEfforts = new Set<string>();

  for (const m of mergedModels) {
    const efforts = inferModelEffortsForApiOrCli(
      effectiveType,
      m,
      mergedModels,
      codexSnap.effortsByModel,
      engine.argsTemplate
    );
    modelEfforts[m] = efforts;
    for (const ef of efforts) unionEfforts.add(ef);
  }

  const availableEfforts =
    unionEfforts.size > 0 ? sortEfforts(unionEfforts) : engine.availableEfforts;

  return {
    ...engine,
    availableModels: mergedModels,
    availableEfforts,
    modelEfforts,
  };
}

const ADAPTERS: Record<EngineType, CliAdapter> = {
  claude: new ClaudeAdapter(),
  codex: new CodexAdapter(),
  gemini: new GeminiAdapter(),
  api: new ApiEngineAdapter(),
  generic: new GenericCliAdapter(),
  mock: new MockAdapter(),
};

export function getCliAdapter(type: EngineType): CliAdapter {
  return ADAPTERS[type];
}

export function listEngines(db: DbHandle): EngineConfig[] {
  const rows = db.prepare('SELECT * FROM engines ORDER BY rowid ASC').all() as Record<string, unknown>[];
  return rows.map((r) => enrichEngineCapabilities(mapEngineRow(r)));
}

export function getEngineById(db: DbHandle, id: string): EngineConfig | null {
  const row = db.prepare('SELECT * FROM engines WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? enrichEngineCapabilities(mapEngineRow(row)) : null;
}

export async function checkAllEngines(
  db: DbHandle,
  broadcast?: (event: ServerWsEvent) => void
): Promise<EngineConfig[]> {
  const rawRows = db.prepare('SELECT * FROM engines ORDER BY rowid ASC').all() as Record<string, unknown>[];
  const engines = rawRows.map(mapEngineRow);
  const now = Date.now();

  const updateStmt = db.prepare(`
    UPDATE engines
    SET binary_path = ?, available_models = ?, available_efforts = ?, health_status = ?, health_message = ?, fix_hint = ?, version = ?, last_checked_at = ?
    WHERE id = ?
  `);

  for (const engine of engines) {
    const adapter = getCliAdapter(engine.type);
    const res = await adapter.checkHealth(engine);
    const stillLimited = engine.cooldownUntil && engine.cooldownUntil > now && res.status === 'ok';
    const nextStatus = stillLimited ? 'rate_limited' : res.status;
    const resolvedBin = res.binaryPath || engine.binaryPath;

    let extraModels: string[] = [];
    if (engine.type === 'gemini' && res.status === 'ok') {
      extraModels = await discoverAgyCliModels(resolvedBin, engine.envVars);
    }
    const mergedModels = discoverLocalEngineModels(
      { ...engine, binaryPath: resolvedBin },
      extraModels
    );
    const enriched = enrichEngineCapabilities({
      ...engine,
      binaryPath: resolvedBin,
      availableModels: mergedModels,
    });

    updateStmt.run(
      resolvedBin,
      JSON.stringify(enriched.availableModels),
      JSON.stringify(enriched.availableEfforts),
      nextStatus,
      res.message,
      res.fixHint ?? null,
      res.version ?? null,
      now,
      engine.id
    );
  }

  const updated = listEngines(db);
  broadcast?.({ type: 'engine:health', payload: { engines: sanitizeEnginesForClient(updated) } });
  return updated;
}
