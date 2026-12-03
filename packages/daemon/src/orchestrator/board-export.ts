import fs from 'node:fs';
import path from 'node:path';
import {
  mapDecisionRow,
  mapGoalRow,
  mapIdeaRow,
  mapProjectRow,
  type DbHandle,
} from '../db/database.js';

export function exportProjectBoardMarkdown(db: DbHandle, projectId: string): string {
  const projRow = db
    .prepare('SELECT * FROM projects WHERE id = ?')
    .get(projectId) as Record<string, unknown> | undefined;
  if (!projRow) throw new Error(`Project not found: ${projectId}`);
  const project = mapProjectRow(projRow);

  const goals = (
    db
      .prepare('SELECT * FROM goals WHERE project_id = ? ORDER BY sort_order ASC, created_at ASC')
      .all(projectId) as Record<string, unknown>[]
  ).map(mapGoalRow);
  const ideas = (
    db
      .prepare('SELECT * FROM ideas WHERE project_id = ? ORDER BY created_at DESC')
      .all(projectId) as Record<string, unknown>[]
  ).map(mapIdeaRow);
  const decisions = (
    db
      .prepare('SELECT * FROM decisions WHERE project_id = ? ORDER BY created_at DESC')
      .all(projectId) as Record<string, unknown>[]
  ).map(mapDecisionRow);

  const lines: string[] = [
    `# ${project.name} — CoveWorker 项目看板快照`,
    '',
    `> 自动单向导出自 CoveWorker SQLite 主库（${new Date().toISOString()}）`,
    '',
    '## 第一性原理',
    '',
    project.firstPrinciples || '（尚未填写）',
    '',
    '## 目标进度',
    '',
  ];

  const horizonLabels: Record<string, string> = {
    near: '近期目标',
    mid: '中期目标',
    far: '远期目标',
  };

  for (const horizon of ['near', 'mid', 'far'] as const) {
    lines.push(`### ${horizonLabels[horizon]}`);
    const group = goals.filter((g) => g.horizon === horizon);
    if (group.length === 0) {
      lines.push('- （暂无）');
    } else {
      for (const g of group) {
        const health = g.runtimeHealth === 'stalled' ? ' [已停滞]' : g.runtimeHealth === 'active' ? ' [活跃]' : '';
        const acc = g.acceptanceMode === 'ai_auto' ? 'AI自动验收' : '人工验收';
        lines.push(`- **[${g.status}]${health}** ${g.title}（${acc}）`);
        if (g.description) lines.push(`  - ${g.description}`);
      }
    }
    lines.push('');
  }

  lines.push('## 待我决策', '');
  const pendingDecs = decisions.filter((d) => d.status === 'pending');
  if (pendingDecs.length === 0) {
    lines.push('- （暂无待拍板事项）');
  } else {
    for (const d of pendingDecs) {
      lines.push(`- **${d.title}** (${d.riskType}): ${d.summary}`);
    }
  }
  lines.push('');

  lines.push('## 灵感表', '');
  if (ideas.length === 0) {
    lines.push('- （暂无）');
  } else {
    for (const idea of ideas) {
      lines.push(`- [${idea.status}] ${idea.content}${idea.pmoNote ? ` — PMO: ${idea.pmoNote}` : ''}`);
    }
  }

  const md = lines.join('\n') + '\n';
  if (fs.existsSync(project.repoPath)) {
    const outDir = path.join(project.repoPath, '.cove');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'BOARD.md'), md, 'utf8');
  }
  return md;
}
