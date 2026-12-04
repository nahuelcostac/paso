import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { BoardApi, configuration } from './api.js';
import { createBoardMcp } from './server.js';

try {
  const api = new BoardApi(configuration(process.env));
  const server = createBoardMcp(api);
  const transport = new StdioServerTransport();
  let stopping: Promise<void> | undefined;
  // An outside agent's session ends when its harness lets go of this server, so what it did can be undone at once.
  const stop = () => stopping ??= api.endSession().finally(() => server.close());
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void stop(); });
  process.stdin.once('end', () => { void stop(); });
  await server.connect(transport);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Paso MCP could not start. Check its environment.');
  process.exitCode = 1;
}
