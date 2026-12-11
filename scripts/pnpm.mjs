import { spawn } from 'node:child_process';
import { win32 } from 'node:path';

/**
 * Start pnpm without a shell. The entry in `npm_execpath` can be a JavaScript file or a standalone executable.
 * On Windows, pnpm on the PATH can be a .cmd file, which needs a shell that would interpret the arguments.
 */
export function pnpmCommand(args, { env = process.env, platform = process.platform, node = process.execPath } = {}) {
  const entry = env.npm_execpath;
  const name = entry && win32.basename(entry);
  if (name && /^pnpm(\.c?js|\.exe)?$/i.test(name)) {
    const executable = /\.exe$/i.test(name) || (platform !== 'win32' && name.toLowerCase() === 'pnpm');
    return executable ? { file: entry, args } : { file: node, args: [entry, ...args] };
  }
  if (platform === 'win32') throw new Error('Start this through pnpm, for example `pnpm dev`.');
  return { file: 'pnpm', args };
}

export function spawnPnpm(args, options = {}) {
  const { file, args: argv } = pnpmCommand(args);
  return spawn(file, argv, { ...options, shell: false });
}
