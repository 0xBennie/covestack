import { ensureDaemonDirectories, getDaemonPaths } from './config.js';
import { createDaemonRuntime } from './api/server.js';

async function main() {
  const paths = getDaemonPaths();
  ensureDaemonDirectories(paths);

  const runtime = createDaemonRuntime({
    paths,
    defaultRepoPath: process.env.COVE_DEFAULT_REPO || process.cwd(),
  });

  runtime.server.listen(paths.port, '0.0.0.0', () => {
    console.log(`[CoveWorker Daemon] listening on http://localhost:${paths.port}`);
    console.log(`[CoveWorker Daemon] SQLite store at ${paths.dbPath}`);
  });

  const shutdown = async () => {
    console.log('[CoveWorker Daemon] shutting down...');
    await runtime.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

setImmediate(() => {
  main().catch((err) => {
    console.error('[CoveWorker Daemon] fatal:', err);
    process.exit(1);
  });
});
