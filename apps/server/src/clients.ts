import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { z } from 'zod';
import { ApiError, isMissing } from './errors.js';
import { writePrivate } from './private-file.js';

/**
 * Credentials for agents that run outside Paso (Claude Code, Codex, Cursor, agy or any MCP client in a terminal or an
 * editor). Each one has a name the person chose, so the app can say which agent is writing, and can be revoked on its
 * own. The clear value is `paso-client.<id>.<secret>`: it is returned once, when it is created, and only a SHA-256 hash
 * of its secret is kept. The secret is 256 random bits, so a fast hash is enough: there is nothing to guess.
 */
export const CLIENT_TOKEN_PATTERN = /^paso-client\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{43})$/;
export const clientTokenPrefix = 'paso-client.';

const nameInput = z.object({ name: z.string().trim().min(1, 'Name the agent.').max(60, 'Use at most 60 characters.') }).strict();
const storedSchema = z.object({
  schemaVersion: z.literal(1),
  clients: z.array(z.object({
    id: z.string().regex(/^[A-Za-z0-9_-]{16}$/),
    name: z.string().min(1).max(60),
    secretHash: z.string().regex(/^[a-f0-9]{64}$/),
    createdAt: z.iso.datetime({ offset: true }),
    lastUsedAt: z.iso.datetime({ offset: true }).optional(),
  }).strict()),
}).strict();
type Stored = z.infer<typeof storedSchema>['clients'][number];

/** What the app shows of a credential. The secret and its hash never leave the service. */
export type ClientInfo = { id: string; name: string; createdAt: string; lastUsedAt?: string };

const hashSecret = (secret: string) => createHash('sha256').update(secret, 'utf8').digest('hex');
const info = ({ id, name, createdAt, lastUsedAt }: Stored): ClientInfo => ({ id, name, createdAt, ...(lastUsedAt ? { lastUsedAt } : {}) });
/** How often “last used” is written to disk at most, per credential. It is shown to the minute. */
const TOUCH_WRITE_MS = 60_000;

/** `clients.json` next to the projects directory by default, never inside it. */
export function clientsPath(dataDir: string, configured?: string) {
  const root = resolve(dataDir);
  const file = resolve(configured ?? join(dirname(root), 'clients.json'));
  if (file === root || file.startsWith(root + sep)) throw new Error('The agent credentials file must be outside dataDir.');
  return file;
}

export class ClientRegistry {
  private clients: Stored[] = [];
  /** A file that exists but can't be read is never replaced silently: credentials can't be changed until it is fixed. */
  private unreadable = false;
  private writes: Promise<void> = Promise.resolve();
  private touched = new Map<string, number>();

  private constructor(readonly file: string) {}

  static async create(file: string) {
    const registry = new ClientRegistry(file);
    try {
      registry.clients = storedSchema.parse(JSON.parse(await readFile(file, 'utf8'))).clients;
    } catch (error) {
      if (!isMissing(error)) registry.unreadable = true;
    }
    return registry;
  }

  list(): ClientInfo[] {
    return [...this.clients].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(info);
  }
  get(id: string): ClientInfo | undefined {
    const found = this.clients.find((client) => client.id === id);
    return found ? info(found) : undefined;
  }

  /** The credential a bearer value names, if it is one of these and its secret matches. */
  verify(token: string): ClientInfo | undefined {
    const match = CLIENT_TOKEN_PATTERN.exec(token);
    if (!match) return undefined;
    const client = this.clients.find((candidate) => candidate.id === match[1]);
    // Compared in constant time even for an unknown ID, so timing says nothing about which IDs exist.
    const expected = Buffer.from(client?.secretHash ?? '0'.repeat(64), 'hex');
    const actual = Buffer.from(hashSecret(match[2]), 'hex');
    return timingSafeEqual(expected, actual) && client ? info(client) : undefined;
  }

  async create(input: unknown): Promise<{ client: ClientInfo; token: string }> {
    const { name } = this.parseName(input);
    let id: string;
    do id = randomBytes(12).toString('base64url'); while (this.clients.some((client) => client.id === id));
    const secret = randomBytes(32).toString('base64url');
    const client: Stored = { id, name, secretHash: hashSecret(secret), createdAt: new Date().toISOString() };
    await this.save((clients) => [...clients, client]);
    return { client: info(client), token: `${clientTokenPrefix}${id}.${secret}` };
  }

  async rename(id: string, input: unknown): Promise<ClientInfo> {
    const client = this.require(id);
    const { name } = this.parseName(input, id);
    const renamed = { ...client, name };
    await this.save((clients) => clients.map((candidate) => candidate.id === id ? { ...candidate, name } : candidate));
    return info(renamed);
  }

  async revoke(id: string) {
    this.require(id);
    await this.save((clients) => clients.filter((client) => client.id !== id));
    this.touched.delete(id);
  }

  /** Records that a credential was used: in memory at once, on disk at most once a minute. */
  touch(id: string) {
    const client = this.clients.find((candidate) => candidate.id === id);
    if (!client) return;
    const now = Date.now();
    client.lastUsedAt = new Date(now).toISOString();
    if (now - (this.touched.get(id) ?? 0) < TOUCH_WRITE_MS || this.unreadable) return;
    this.touched.set(id, now);
    void this.save((clients) => clients).catch(() => {});
  }

  private parseName(input: unknown, except?: string) {
    const parsed = nameInput.parse(input);
    if (this.clients.some((client) => client.id !== except && client.name.toLowerCase() === parsed.name.toLowerCase())) {
      throw new ApiError(409, 'NAME_TAKEN', 'Another connected agent already has this name.');
    }
    return parsed;
  }
  private require(id: string) {
    const client = this.clients.find((candidate) => candidate.id === id);
    if (!client) throw new ApiError(404, 'NOT_FOUND', "That connected agent doesn't exist.");
    return client;
  }
  /** Changes are applied one at a time, each to the list the one before it left, and kept only once on disk. */
  private save(change: (clients: Stored[]) => Stored[]) {
    if (this.unreadable) {
      return Promise.reject(new ApiError(500, 'CLIENTS_UNREADABLE', "Paso couldn't read its list of connected agents. Fix or remove clients.json in Paso's data folder."));
    }
    const write = this.writes.then(async () => {
      const next = change(this.clients);
      await writePrivate(this.file, `${JSON.stringify({ schemaVersion: 1, clients: next } satisfies z.infer<typeof storedSchema>, null, 2)}\n`);
      this.clients = next;
    });
    this.writes = write.catch(() => {});
    return write;
  }
}
