import type { EngineType, ServerWsEvent, WorkerNodeInfo } from '@coveworker/shared';
import type { WorkerNode } from './types.js';

export class WorkerRegistry {
  private nodes = new Map<string, WorkerNode>();

  constructor(private readonly broadcast?: (event: ServerWsEvent) => void) {}

  registerNode(node: WorkerNode): void {
    this.nodes.set(node.id, node);
    this.emitUpdate();
  }

  unregisterNode(nodeId: string): void {
    if (this.nodes.delete(nodeId)) {
      this.emitUpdate();
    }
  }

  listWorkers(): WorkerNodeInfo[] {
    return Array.from(this.nodes.values()).map((n) => n.getInfo());
  }

  getNode(id: string): WorkerNode | undefined {
    return this.nodes.get(id);
  }

  /**
   * Select an available WorkerNode capable of running the given engine.
   * Prefers local node for local-only contexts, or falls back to idle remote nodes in V2.
   */
  pickWorker(engineType: EngineType, preferredNodeId = 'local-main'): WorkerNode {
    const preferred = this.nodes.get(preferredNodeId);
    if (preferred && preferred.supportsEngine(engineType)) {
      return preferred;
    }
    for (const node of this.nodes.values()) {
      if (node.supportsEngine(engineType)) {
        return node;
      }
    }
    throw new Error(`没有可用的 WorkerNode 支持引擎类型: ${engineType}`);
  }

  cancelRunAnywhere(runId: string): boolean {
    for (const node of this.nodes.values()) {
      if (node.cancel(runId)) return true;
    }
    return false;
  }

  private emitUpdate(): void {
    this.broadcast?.({
      type: 'worker:updated',
      payload: { workers: this.listWorkers() },
    });
  }
}
