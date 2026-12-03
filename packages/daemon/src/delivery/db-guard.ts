import type { DbGuardFinding } from '@coveworker/shared';

interface DestructiveRule {
  rule: string;
  pattern: RegExp;
}

const DESTRUCTIVE_DB_RULES: DestructiveRule[] = [
  {
    rule: '删除数据表 / 数据库（DROP TABLE / DATABASE / SCHEMA）',
    pattern: /\bDROP\s+(?:TABLE|DATABASE|SCHEMA)\b/i,
  },
  {
    rule: '删除数据表列（DROP COLUMN）可能导致数据永久丢失',
    pattern: /\bDROP\s+COLUMN\b/i,
  },
  {
    rule: '清空全表数据（TRUNCATE）',
    pattern: /\bTRUNCATE\s+(?:TABLE\s+)?[a-zA-Z0-9_`"]/i,
  },
  {
    rule: '修改现有字段类型（ALTER/MODIFY COLUMN TYPE）存在锁表或截断风险',
    pattern: /\bALTER\s+TABLE\b[^\n;]*(?:\bALTER\s+COLUMN\b[^\n;]*\bTYPE\b|\bMODIFY\s+COLUMN\b)/i,
  },
  {
    rule: '无条件全表删除（DELETE FROM 未带 WHERE）',
    pattern: /\bDELETE\s+FROM\s+[a-zA-Z0-9_."`]+(?=\s*;|\s*$)(?![^\n;]*\bWHERE\b)/i,
  },
  {
    rule: '破坏性 ORM 迁移命令（migrate reset / --force-reset / --accept-data-loss）',
    pattern: /(?:prisma\s+migrate\s+reset|--force-reset|--accept-data-loss)/i,
  },
];

/**
 * Inspect added lines in a git unified diff (or raw SQL migration text)
 * for destructive database statements that require human approval.
 */
export function scanDestructiveDbChanges(diffOrSql: string): DbGuardFinding[] {
  if (!diffOrSql.trim()) return [];
  const lines = diffOrSql.split('\n');
  const isDiff = lines.some((l) => l.startsWith('+++ ') || l.startsWith('diff --git '));

  const findings: DbGuardFinding[] = [];
  let currentFile: string | undefined;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (isDiff && raw.startsWith('+++ b/')) {
      currentFile = raw.slice('+++ b/'.length).trim();
      continue;
    }

    if (isDiff) {
      if (!raw.startsWith('+') || raw.startsWith('+++')) continue;
    }

    const line = isDiff ? raw.slice(1) : raw;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('--') || trimmed.startsWith('#') || trimmed.startsWith('//')) {
      continue;
    }

    for (const rule of DESTRUCTIVE_DB_RULES) {
      if (rule.pattern.test(trimmed)) {
        findings.push({
          file: currentFile,
          line: i + 1,
          rule: rule.rule,
          snippet: trimmed.slice(0, 160),
          severity: 'blocker',
        });
      }
    }
  }

  return findings;
}
