import { randomUUID } from 'node:crypto';
import type { GoalDependency, GoalDependencyKind } from '@coveworker/shared';
import { mapGoalDependencyRow, type DbHandle } from '../db/database.js';

export function listGoalDependencies(db: DbHandle, projectId: string): GoalDependency[] {
  const rows = db
    .prepare('SELECT * FROM goal_dependencies WHERE project_id = ? ORDER BY created_at ASC')
    .all(projectId) as Record<string, unknown>[];
  return rows.map(mapGoalDependencyRow);
}

/**
 * Checks if adding a directed edge `fromGoalId -> toGoalId` would create a cycle
 * among blocking dependencies (or self-loop for any kind).
 */
export function wouldCreateDependencyCycle(
  existing: GoalDependency[],
  fromGoalId: string,
  toGoalId: string,
  kind: GoalDependencyKind
): boolean {
  if (fromGoalId === toGoalId) return true;
  if (kind !== 'blocks') return false;

  const adj = new Map<string, string[]>();
  for (const dep of existing) {
    if (dep.kind !== 'blocks') continue;
    const list = adj.get(dep.fromGoalId) ?? [];
    list.push(dep.toGoalId);
    adj.set(dep.fromGoalId, list);
  }

  // If `fromGoalId` is reachable from `toGoalId`, adding `fromGoalId -> toGoalId` forms a cycle.
  const visited = new Set<string>();
  const stack = [toGoalId];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur === fromGoalId) return true;
    if (visited.has(cur)) continue;
    visited.add(cur);
    for (const nxt of adj.get(cur) ?? []) {
      if (!visited.has(nxt)) stack.push(nxt);
    }
  }
  return false;
}

export function createGoalDependency(
  db: DbHandle,
  input: {
    projectId: string;
    fromGoalId: string;
    toGoalId: string;
    kind?: GoalDependencyKind;
  }
): GoalDependency {
  const kind: GoalDependencyKind = input.kind ?? 'blocks';
  if (input.fromGoalId === input.toGoalId) {
    throw new Error('Cannot create a self-dependency on the same goal.');
  }

  const fromGoal = db
    .prepare('SELECT id, project_id FROM goals WHERE id = ?')
    .get(input.fromGoalId) as { id: string; project_id: string } | undefined;
  const toGoal = db
    .prepare('SELECT id, project_id FROM goals WHERE id = ?')
    .get(input.toGoalId) as { id: string; project_id: string } | undefined;
  if (!fromGoal || !toGoal) {
    throw new Error('Both fromGoalId and toGoalId must exist.');
  }
  if (fromGoal.project_id !== input.projectId || toGoal.project_id !== input.projectId) {
    throw new Error('Goal dependencies must belong to the same project.');
  }

  const existing = listGoalDependencies(db, input.projectId);
  const dup = existing.find(
    (d) => d.fromGoalId === input.fromGoalId && d.toGoalId === input.toGoalId
  );
  if (dup) {
    if (dup.kind !== kind) {
      if (wouldCreateDependencyCycle(existing.filter((d) => d.id !== dup.id), input.fromGoalId, input.toGoalId, kind)) {
        throw new Error('Dependency would create a circular blocking cycle.');
      }
      db.prepare('UPDATE goal_dependencies SET kind = ? WHERE id = ?').run(kind, dup.id);
      return mapGoalDependencyRow(
        db.prepare('SELECT * FROM goal_dependencies WHERE id = ?').get(dup.id) as Record<string, unknown>
      );
    }
    return dup;
  }

  if (wouldCreateDependencyCycle(existing, input.fromGoalId, input.toGoalId, kind)) {
    throw new Error('Dependency would create a circular blocking cycle.');
  }

  const id = `dep-${randomUUID().slice(0, 8)}`;
  const now = Date.now();
  db.prepare(
    `INSERT INTO goal_dependencies (id, project_id, from_goal_id, to_goal_id, kind, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, input.projectId, input.fromGoalId, input.toGoalId, kind, now);

  return mapGoalDependencyRow(
    db.prepare('SELECT * FROM goal_dependencies WHERE id = ?').get(id) as Record<string, unknown>
  );
}

export function deleteGoalDependency(db: DbHandle, id: string): GoalDependency | null {
  const row = db
    .prepare('SELECT * FROM goal_dependencies WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  const dep = mapGoalDependencyRow(row);
  db.prepare('DELETE FROM goal_dependencies WHERE id = ?').run(id);
  return dep;
}
