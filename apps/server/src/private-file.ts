import { randomBytes } from 'node:crypto';
import { mkdir, open, unlink } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { atomicRename } from './atomic-rename.js';

/** Writes a file only this user can read, through a flushed temporary file and a rename, so a crash never leaves half of it. */
export async function writePrivate(file: string, data: string) {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const temp = join(dirname(file), `.${basename(file)}.${randomBytes(12).toString('hex')}.tmp`);
  try {
    const handle = await open(temp, 'wx', 0o600);
    try { await handle.writeFile(data); await handle.sync(); } finally { await handle.close(); }
    await atomicRename(temp, file);
  } finally { await unlink(temp).catch(() => {}); }
}
