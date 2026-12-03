/**
 * Per-task / per-worktree FIFO async write lock queue.
 * Ensures only one writable Genie mutates a shared task Worktree at a time,
 * while read-only Genies run concurrently without blocking.
 */
export class WorktreeWriteLock {
  private readonly tails = new Map<string, Promise<void>>();
  private readonly activeCounts = new Map<string, number>();

  isLocked(key: string): boolean {
    return (this.activeCounts.get(key) ?? 0) > 0;
  }

  async acquire(key: string): Promise<() => void> {
    const prev = this.tails.get(key) ?? Promise.resolve();
    let releaseCurrent!: () => void;
    const current = new Promise<void>((resolve) => {
      releaseCurrent = resolve;
    });
    const nextTail = prev.then(() => current, () => current);
    this.tails.set(key, nextTail);
    this.activeCounts.set(key, (this.activeCounts.get(key) ?? 0) + 1);

    await prev;

    let released = false;
    return () => {
      if (released) return;
      released = true;
      const count = (this.activeCounts.get(key) ?? 1) - 1;
      if (count <= 0) {
        this.activeCounts.delete(key);
      } else {
        this.activeCounts.set(key, count);
      }
      if (this.tails.get(key) === nextTail) {
        this.tails.delete(key);
      }
      releaseCurrent();
    };
  }

  async withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const release = await this.acquire(key);
    try {
      return await fn();
    } finally {
      release();
    }
  }
}
