import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createCoveMcpServer } from './tools.js';

const DAEMON_URL = process.env.COVE_DAEMON_URL || 'http://127.0.0.1:4321';

async function main() {
  const spawnDepth = Number(process.env.COVE_SPAWN_DEPTH || '0');
  const server = createCoveMcpServer({
    daemonUrl: DAEMON_URL,
    defaultProjectId: process.env.COVE_PROJECT_ID || undefined,
    defaultSessionId: process.env.COVE_SESSION_ID || undefined,
    defaultGoalId: process.env.COVE_GOAL_ID || undefined,
    spawnDepth: Number.isFinite(spawnDepth) ? spawnDepth : 0,
  });
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('[coveworker-mcp] fatal:', err);
  process.exit(1);
});
