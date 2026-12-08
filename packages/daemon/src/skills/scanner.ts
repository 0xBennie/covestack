import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ProjectRuleFile, SkillDescriptor, SkillScope, SkillTier } from '@coveworker/shared';

export const DEFAULT_BASE_SKILL_NAMES = [
  'cove-tabbit',
  'cove-computer-use',
  'cove-subagents',
] as const;

export const DEFAULT_BASE_SKILL_SET = new Set<string>(DEFAULT_BASE_SKILL_NAMES);

export interface SkillScanRoot {
  source: string;
  dir: string;
  scope: SkillScope;
}

export interface ScanSkillsResult {
  skills: SkillDescriptor[];
  ruleFiles: ProjectRuleFile[];
  rootsScanned: SkillScanRoot[];
}

export interface ScanSkillsOptions {
  globalRoots?: Array<{ source: string; dir: string }>;
  includeBuiltins?: boolean;
  policyMap?: Map<string, SkillTier>;
}

export function resolveSkillTier(
  skillName: string,
  policyMap?: Map<string, SkillTier>
): SkillTier {
  const configured = policyMap?.get(skillName);
  if (configured === 'base' || configured === 'specialized') {
    return configured;
  }
  return DEFAULT_BASE_SKILL_SET.has(skillName) ? 'base' : 'specialized';
}

export function resolveEffectiveSkillsForRole(
  allSkills: SkillDescriptor[],
  roleSkillNames: string[] = [],
  extraSkillNames: string[] = []
): {
  baseSkills: SkillDescriptor[];
  specializedSkills: SkillDescriptor[];
  allBoundSkills: SkillDescriptor[];
} {
  const baseSkills = allSkills.filter(
    (s) => (s.tier ?? resolveSkillTier(s.name)) === 'base'
  );
  const baseNames = new Set(baseSkills.map((s) => s.name));
  const extraSet = new Set([...roleSkillNames, ...extraSkillNames]);
  const specializedSkills = allSkills.filter(
    (s) => !baseNames.has(s.name) && extraSet.has(s.name)
  );
  return {
    baseSkills,
    specializedSkills,
    allBoundSkills: [...baseSkills, ...specializedSkills],
  };
}

const RULE_FILENAMES = ['CLAUDE.md', 'AGENTS.md', 'GEMINI.md', '.cursorrules'] as const;

export function getBuiltinSkillRoots(): Array<{ source: string; dir: string }> {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, '../../skills-builtins'),
    path.resolve(here, '../skills-builtins'),
    path.resolve(process.cwd(), 'packages/daemon/skills-builtins'),
  ];
  const builtinDir = candidates.find((dir) => fs.existsSync(dir));
  if (!builtinDir) return [];
  return [{ source: 'coveworker-builtin', dir: builtinDir }];
}

export function getDefaultGlobalSkillRoots(): Array<{ source: string; dir: string }> {
  const home = os.homedir();
  return [
    { source: 'agents', dir: path.join(home, '.agents', 'skills') },
    { source: 'codex', dir: path.join(home, '.codex', 'skills') },
    { source: 'claude', dir: path.join(home, '.claude', 'skills') },
    { source: 'gemini', dir: path.join(home, '.gemini', 'config', 'skills') },
  ];
}

export function getProjectSkillRoots(repoPath: string): Array<{ source: string; dir: string }> {
  if (!repoPath) return [];
  return [
    { source: 'project:.agents', dir: path.join(repoPath, '.agents', 'skills') },
    { source: 'project:.claude', dir: path.join(repoPath, '.claude', 'skills') },
    { source: 'project:.codex', dir: path.join(repoPath, '.codex', 'skills') },
  ];
}

function parseSkillMarkdown(raw: string, fallbackName: string): { name: string; description: string } {
  const trimmed = raw.trimStart();
  let name = fallbackName;
  let description = '';
  let body = raw;

  if (trimmed.startsWith('---')) {
    const endIdx = trimmed.indexOf('\n---', 3);
    if (endIdx !== -1) {
      const frontmatter = trimmed.slice(3, endIdx);
      body = trimmed.slice(endIdx + 4);
      const lines = frontmatter.split(/\r?\n/);
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        const nameMatch = line.match(/^name:\s*(.+)$/i);
        if (nameMatch) {
          name = nameMatch[1].trim().replace(/^['"]|['"]$/g, '') || fallbackName;
          continue;
        }
        const descMatch = line.match(/^description:\s*(.*)$/i);
        if (descMatch) {
          const val = descMatch[1].trim();
          if (val === '|' || val === '>') {
            const collected: string[] = [];
            for (let j = i + 1; j < lines.length; j += 1) {
              if (/^\s+/.test(lines[j])) {
                collected.push(lines[j].trim());
              } else {
                break;
              }
            }
            description = collected.join(' ');
          } else {
            description = val.replace(/^['"]|['"]$/g, '');
          }
        }
      }
    }
  }

  if (!description) {
    const firstContentLine = body
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0 && !l.startsWith('#'));
    description = firstContentLine || '暂无描述';
  }

  return {
    name,
    description: description.slice(0, 220),
  };
}

function collectSkillFiles(rootDir: string, depth = 0, maxDepth = 2): string[] {
  if (!fs.existsSync(rootDir)) return [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return [];
  }

  const results: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(rootDir, entry.name);
    if (entry.isFile() && entry.name === 'SKILL.md') {
      results.push(fullPath);
    } else if ((entry.isDirectory() || entry.isSymbolicLink()) && depth < maxDepth) {
      // Skip noise dirs
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      results.push(...collectSkillFiles(fullPath, depth + 1, maxDepth));
    }
  }
  return results;
}

export function scanSkills(repoPath: string, options: ScanSkillsOptions = {}): ScanSkillsResult {
  const projectRoots: SkillScanRoot[] = getProjectSkillRoots(repoPath).map((r) => ({
    ...r,
    scope: 'project' as const,
  }));
  const globalRoots: SkillScanRoot[] = (options.globalRoots ?? getDefaultGlobalSkillRoots()).map(
    (r) => ({
      ...r,
      scope: 'global' as const,
    })
  );
  const useBuiltins = options.includeBuiltins ?? options.globalRoots === undefined;
  const builtinRoots: SkillScanRoot[] = useBuiltins
    ? getBuiltinSkillRoots().map((r) => ({
        ...r,
        scope: 'global' as const,
      }))
    : [];

  // Project roots first, then user global roots, then CoveWorker built-in recommended skills
  const orderedRoots = [...projectRoots, ...globalRoots, ...builtinRoots];
  const byName = new Map<string, SkillDescriptor>();

  for (const root of orderedRoots) {
    const skillFiles = collectSkillFiles(root.dir);
    for (const filePath of skillFiles) {
      try {
        const raw = fs.readFileSync(filePath, 'utf8');
        const dirPath = path.dirname(filePath);
        const fallbackName = path.basename(dirPath);
        const { name, description } = parseSkillMarkdown(raw, fallbackName);
        if (!byName.has(name)) {
          byName.set(name, {
            name,
            description,
            scope: root.scope,
            tier: resolveSkillTier(name, options.policyMap),
            source: root.source,
            filePath,
            dirPath,
          });
        }
      } catch {
        // Ignore unreadable skill file
      }
    }
  }

  const ruleFiles: ProjectRuleFile[] = [];
  if (repoPath && fs.existsSync(repoPath)) {
    for (const name of RULE_FILENAMES) {
      const candidate = path.join(repoPath, name);
      try {
        const stat = fs.statSync(candidate);
        if (stat.isFile()) {
          const raw = fs.readFileSync(candidate, 'utf8');
          ruleFiles.push({
            name,
            filePath: candidate,
            sizeBytes: stat.size,
            preview: raw.slice(0, 400),
          });
        }
      } catch {
        // Ignore missing/unreadable rule file
      }
    }
  }

  return {
    skills: Array.from(byName.values()).sort((a, b) => a.name.localeCompare(b.name)),
    ruleFiles,
    rootsScanned: orderedRoots,
  };
}

function isInsideRoot(targetRealPath: string, rootDir: string): boolean {
  if (!rootDir || !fs.existsSync(rootDir)) return false;
  try {
    const rootReal = fs.realpathSync(rootDir);
    const rel = path.relative(rootReal, targetRealPath);
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  } catch {
    return false;
  }
}

export function readDiscoveredSkillFile(
  filePath: string,
  repoPath: string,
  options: ScanSkillsOptions = {}
): { filePath: string; content: string } {
  if (!filePath || filePath.includes('\0')) {
    throw new Error('Invalid skill file path');
  }
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error('Skill or rule file not found');
  }
  const realTarget = fs.realpathSync(resolved);
  const basename = path.basename(realTarget);
  const isRuleFile = (RULE_FILENAMES as readonly string[]).includes(basename);
  const isSkillFile = basename === 'SKILL.md';

  if (!isRuleFile && !isSkillFile) {
    throw new Error('Access denied: only SKILL.md or recognized project rule files may be read');
  }

  const allowedRoots = [
    ...(repoPath ? [repoPath] : []),
    ...getProjectSkillRoots(repoPath).map((r) => r.dir),
    ...(options.globalRoots ?? getDefaultGlobalSkillRoots()).map((r) => r.dir),
    ...getBuiltinSkillRoots().map((r) => r.dir),
  ];

  const permitted = allowedRoots.some((root) => isInsideRoot(realTarget, root));
  if (!permitted) {
    throw new Error('Access denied: path is outside allowed skill or repository roots');
  }

  return {
    filePath: realTarget,
    content: fs.readFileSync(realTarget, 'utf8'),
  };
}
