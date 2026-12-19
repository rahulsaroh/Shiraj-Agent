import { AsyncLocalStorage } from 'node:async_hooks';
import { type Agent, request } from 'node:http';
import { createConnection } from 'node:net';
import WebSocket from 'ws';

export type ConfinedRun = {
  pipe: string;
  script: string;
  node: string;
  orgPipe: string;
  token: string;
  teamId: string;
  runId: string;
  agent: Agent;
  team: string;
};

export const confinedRun = new AsyncLocalStorage<ConfinedRun>();

/** Keep the HTTP connection separate from the turn stream. */
export function openRunSocket(run: ConfinedRun): WebSocket {
  return new WebSocket('ws://localhost/ws', {
    createConnection: () => createConnection(run.pipe + '1'),
    handshakeTimeout: 15000,
  });
}

/** The desktop backend client uses JSON requests and bounded JSON replies. */
export async function requestRun(run: ConfinedRun, path: string, init: RequestInit = {}): Promise<Response> {
  if (!path.startsWith('/')) throw new Error('Invalid backend route');
  const body = init.body;
  if (body != null && typeof body !== 'string') throw new Error('Expected a JSON request');
  return new Promise((resolve, reject) => {
    const req = request(
      {
        agent: run.agent,
        socketPath: run.pipe + '0',
        path,
        method: init.method ?? 'GET',
        headers: Object.fromEntries(new Headers(init.headers).entries()),
        signal: init.signal ?? undefined,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > 32 * 1024 * 1024) res.destroy(new Error('Backend response limit exceeded'));
          else chunks.push(chunk);
        });
        res.on('error', reject);
        res.on('end', () => {
          const status = res.statusCode ?? 502;
          try {
            resolve(
              new Response(size ? new Uint8Array(Buffer.concat(chunks)) : null, {
                status,
                headers: { 'content-type': res.headers['content-type'] ?? 'application/json' },
              })
            );
          } catch (error) {
            reject(error);
          }
        });
      }
    );
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('Backend pipe timeout')));
    req.end(body);
  });
}
