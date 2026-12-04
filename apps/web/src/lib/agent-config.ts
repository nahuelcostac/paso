import type { AgentSetup } from './api';

export type ConfigHarness = 'claude' | 'codex' | 'cursor' | 'agy' | 'other';
/** One way to connect a harness: a command to run once in a terminal, or text to put in its configuration file. */
export type ConfigSnippet = { kind: 'command' | 'file'; where: string; text: string };
export type HarnessConfig = { id: ConfigHarness; label: string; snippets: ConfigSnippet[] };

/** The name the board server goes by in each harness's configuration: its tools appear as `paso`'s. */
export const SERVER_NAME = 'paso';

/** A POSIX shell word: as it is when it is safe, otherwise in single quotes. */
const posix = (value: string) => /^[A-Za-z0-9_\-./=:@%+,]+$/.test(value) ? value : `'${value.replaceAll("'", `'"'"'`)}'`;
/** A PowerShell or cmd word: in double quotes when it has a space or a character either shell reads. */
const windows = (value: string) => /^[A-Za-z0-9_\-./=:@%+,\\]+$/.test(value) ? value : `"${value.replaceAll('"', '\\"')}"`;

/**
 * What Settings › “Connect an agent…” offers to copy for each harness, for one credential. Each starts the same board
 * MCP server Paso's own agents use, from where this Paso has it, with the credential in that server's environment.
 * Nothing goes in a project's files: each command writes to the harness's own user configuration.
 */
export function harnessConfigs(setup: AgentSetup, token: string): HarnessConfig[] {
  const quote = setup.platform === 'win32' ? windows : posix;
  const env: Record<string, string> = { PASO_CLIENT_TOKEN: token, ...setup.env };
  const pairs = Object.entries(env).map(([key, value]) => `${key}=${value}`);
  const launch = [setup.command, ...setup.args].map(quote).join(' ');
  const server = { command: setup.command, args: setup.args, env };
  const home = setup.platform === 'win32' ? '%USERPROFILE%\\' : '~/';
  const sep = setup.platform === 'win32' ? '\\' : '/';
  const toml = [
    `[mcp_servers.${SERVER_NAME}]`,
    `command = ${JSON.stringify(setup.command)}`,
    `args = [${setup.args.map((arg) => JSON.stringify(arg)).join(', ')}]`,
    `env = { ${Object.entries(env).map(([key, value]) => `${key} = ${JSON.stringify(value)}`).join(', ')} }`,
  ].join('\n');
  return [
    { id: 'claude', label: 'Claude Code', snippets: [{
      kind: 'command', where: 'Run once in a terminal. It adds Paso for your user, in every folder.',
      text: `claude mcp add --scope user ${SERVER_NAME} ${pairs.map((pair) => `-e ${quote(pair)}`).join(' ')} -- ${launch}`,
    }] },
    { id: 'codex', label: 'Codex', snippets: [
      { kind: 'command', where: 'Run once in a terminal.', text: `codex mcp add ${SERVER_NAME} ${pairs.map((pair) => `--env ${quote(pair)}`).join(' ')} -- ${launch}` },
      { kind: 'file', where: `Or add it to ${home}.codex${sep}config.toml`, text: toml },
    ] },
    { id: 'cursor', label: 'Cursor', snippets: [{
      kind: 'file', where: `Add it to ${home}.cursor${sep}mcp.json, for every folder. Not to a project's .cursor folder.`,
      text: JSON.stringify({ mcpServers: { [SERVER_NAME]: server } }, null, 2),
    }] },
    { id: 'agy', label: 'Antigravity', snippets: [{
      kind: 'command', where: 'Run once in a terminal.',
      text: `agy mcp add ${pairs.map((pair) => `--env ${quote(pair)}`).join(' ')} ${SERVER_NAME} ${launch}`,
    }] },
    { id: 'other', label: 'Other', snippets: [{
      kind: 'file', where: 'Any MCP client: a stdio server with this command, arguments and environment.',
      text: JSON.stringify(server, null, 2),
    }] },
  ];
}
