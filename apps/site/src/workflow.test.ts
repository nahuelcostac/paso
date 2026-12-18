import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SITE_BASE } from '../vite.config';

// A Windows checkout has CRLF line endings.
const source = readFileSync(join(import.meta.dirname, '../../../.github/workflows/site.yml'), 'utf8').replace(/\r\n/g, '\n');
/** The lines of one job, up to the next job. */
const job = (name: string) => source.split(/^ {2}(?=[\w-]+:$)/m).find((part) => part.startsWith(`${name}:`)) ?? '';

describe('the Pages workflow', () => {
  it('pins every action to a full commit SHA with its version', () => {
    const uses = [...source.matchAll(/^\s*(?:-\s*)?uses:\s*(\S+)(.*)$/gm)];
    expect(uses.length).toBeGreaterThan(0);
    for (const [line, ref, comment] of uses) {
      expect(ref, line).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/);
      expect(comment, line).toMatch(/^ # v\d+(\.\d+)*$/);
    }
  });

  it('reads by default and gives Pages access only to the deploy job', () => {
    expect(source).toMatch(/^permissions:\n {2}contents: read\n/m);
    expect(job('build')).not.toContain('permissions:');
    expect(job('deploy')).toMatch(/permissions:\n {6}pages: write\n {6}id-token: write\n/);
    expect(source.match(/write/g)).toHaveLength(2);
    expect(source).toContain('persist-credentials: false');
  });

  it('publishes the site build from main, at the root of its own domain', () => {
    expect(source).toMatch(/push:\n {4}branches: \[main\]/);
    expect(job('build')).toContain("pnpm --filter '@paso/site' build");
    expect(job('build')).toContain('path: apps/site/dist');
    expect(SITE_BASE).toBe('/');
  });
});
