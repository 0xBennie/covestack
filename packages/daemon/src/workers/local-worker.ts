import { randomUUID } from 'node:crypto';
import type { EngineType, TraceStep, WorkerNodeInfo } from '@coveworker/shared';
import { getCliAdapter } from '../adapters/registry.js';
import type { ContextManager } from '../orchestrator/context.js';
import type { WorkerNode, WorkerTaskHooks, WorkerTaskResult, WorkerTaskSpec } from './types.js';

export class LocalWorkerNode implements WorkerNode {
  readonly id = 'local-main';
  readonly name = '本机工作台 (LocalWorkerNode)';
  readonly kind = 'local' as const;

  private activeControllers = new Map<string, AbortController>();

  constructor(private readonly contextManager: ContextManager) {}

  getInfo(): WorkerNodeInfo {
    return {
      id: this.id,
      name: this.name,
      kind: this.kind,
      status: this.activeControllers.size > 0 ? 'busy' : 'online',
      capabilities: ['claude', 'codex', 'gemini', 'api', 'generic', 'mock'],
      activeRunCount: this.activeControllers.size,
      lastSeenAt: Date.now(),
    };
  }

  supportsEngine(_engineType: EngineType): boolean {
    return true;
  }

  cancel(runId: string): boolean {
    const controller = this.activeControllers.get(runId);
    if (!controller) return false;
    controller.abort();
    return true;
  }

  async execute(spec: WorkerTaskSpec, hooks: WorkerTaskHooks): Promise<WorkerTaskResult> {
    const controller = new AbortController();
    this.activeControllers.set(spec.runId, controller);

    const steps: TraceStep[] = [];
    const artifactIds: string[] = [];
    let inputTokens = 0;
    let outputTokens = 0;
    let externalSessionId: string | undefined;

    try {
      const adapter = getCliAdapter(spec.engine.type);
      const finalText = await adapter.run({
        engine: spec.engine,
        prompt: spec.prompt,
        systemPrompt: spec.systemPrompt,
        cwd: spec.cwd,
        model: spec.model,
        effort: spec.effort,
        permission: spec.permission,
        permissionPreset: spec.permissionPreset,
        resumeSessionId: spec.resumeSessionId,
        mcpConfigPath: spec.mcpConfigPath,
        mcpHttpUrl: spec.mcpHttpUrl,
        mcpEnv: spec.mcpEnv,
        roleSlug: spec.roleSlug,
        abortSignal: controller.signal,
        onEvent: (event) => {
          hooks.onHeartbeat();
          switch (event.type) {
            case 'session_id':
              externalSessionId = event.sessionId;
              hooks.onExternalSessionId(event.sessionId);
              break;
            case 'text_delta':
              hooks.onTextDelta(event.delta);
              break;
            case 'trace_step': {
              const step: TraceStep = {
                id: randomUUID().slice(0, 8),
                kind: event.kind || 'info',
                label: event.label,
                detail: event.detail,
                ...(event.subagent ? { subagent: event.subagent } : {}),
                timestamp: Date.now(),
              };
              steps.push(step);
              hooks.onTraceStep(step);
              break;
            }
            case 'plan_update':
              hooks.onPlanUpdate?.(event.items);
              break;
            case 'tool_output': {
              const collapsed = this.contextManager.collapseToolOutput(
                spec.runId,
                event.toolName,
                event.rawOutput
              );
              if (collapsed.artifactId) {
                artifactIds.push(collapsed.artifactId);
              }
              const step: TraceStep = {
                id: randomUUID().slice(0, 8),
                kind: 'tool',
                label: event.toolName,
                detail: collapsed.summary,
                artifactId: collapsed.artifactId,
                timestamp: Date.now(),
              };
              steps.push(step);
              hooks.onTraceStep(step);
              break;
            }
            case 'usage':
              inputTokens += event.inputTokens;
              outputTokens += event.outputTokens;
              break;
            case 'rate_limit':
              hooks.onRateLimit(spec.engine.id, event.message, event.cooldownMs);
              break;
            default:
              break;
          }
        },
      });

      const handoffSummary = buildHandoffSummary(finalText);
      return {
        finalText,
        handoffSummary,
        inputTokens,
        outputTokens,
        externalSessionId,
        artifactIds,
        steps,
      };
    } finally {
      this.activeControllers.delete(spec.runId);
    }
  }
}

function buildHandoffSummary(text: string): string {
  const clean = text.trim();
  if (clean.length <= 420) return clean;
  return clean.slice(0, 400).trimEnd() + '…';
}
