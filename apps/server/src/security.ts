import { timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { ApiError } from './errors.js';
import { clientTokenPrefix, type ClientInfo } from './clients.js';

/** Who a request comes from: the app (and the agents it starts) with the session token, or an outside agent's credential. */
export type Principal = { kind: 'app' } | { kind: 'client'; client: ClientInfo };

/**
 * Checks Host, Origin and the bearer value. The session token is the whole service's credential. An outside agent's
 * credential (`verifyClient`) is accepted only on plain HTTP, never for the event stream, and only for the routes in
 * client-scope.ts, which the server checks next.
 */
export function authorize(request: IncomingMessage, token: string, port: number, allowedOrigins: Set<string>, websocket = false,
  verifyClient?: (value: string) => ClientInfo | undefined): Principal {
  for (const name of ['host', 'origin', 'authorization', 'sec-websocket-protocol']) {
    if (request.rawHeaders.filter((header, index) => index % 2 === 0 && header.toLowerCase() === name).length > 1) {
      throw new ApiError(403, 'FORBIDDEN', 'Duplicate security header.');
    }
  }
  if (!new Set([`127.0.0.1:${port}`, `localhost:${port}`]).has(request.headers.host ?? '')) {
    throw new ApiError(403, 'FORBIDDEN_HOST', 'Unexpected Host.');
  }
  const origin = request.headers.origin;
  if (origin !== undefined && !allowedOrigins.has(origin)) throw new ApiError(403, 'FORBIDDEN_ORIGIN', 'Unexpected Origin.');
  const provided = websocket
    ? request.headers['sec-websocket-protocol']?.split(',').map((p) => p.trim()).find((p) => p.startsWith('paso-token.'))?.slice(11)
    : request.headers.authorization?.startsWith('Bearer ') ? request.headers.authorization.slice(7) : undefined;
  if (!websocket && verifyClient && provided?.startsWith(clientTokenPrefix)) {
    // An outside agent never comes from a web page: a browser request with an Origin is refused even with a valid credential.
    const client = origin === undefined ? verifyClient(provided) : undefined;
    if (!client) throw new ApiError(401, 'UNAUTHORIZED', "This agent's credential isn't valid. It may have been revoked.");
    return { kind: 'client', client };
  }
  const actual = Buffer.from(provided ?? '');
  const expected = Buffer.from(token);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new ApiError(401, 'UNAUTHORIZED', 'A valid session token is required.');
  }
  return { kind: 'app' };
}
