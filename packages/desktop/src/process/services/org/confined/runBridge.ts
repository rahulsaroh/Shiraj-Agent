import { createServer, request, type Server } from 'node:http';
import { once } from 'node:events';
import type { OrgToolExecutionRequest, OrgToolExecutionResponse } from '@process/resources/builtinMcp/orgBridgeServer';

export type ToolScope = Omit<OrgToolExecutionRequest, 'tool' | 'args'>;
export type RunBridgeOptions = {
  token: string;
  modelPort: number;
  models: string[];
  scope: ToolScope;
  execute: (request: OrgToolExecutionRequest) => Promise<OrgToolExecutionResponse>;
};

/** Bind authority to the run on the trusted side. The sandbox never receives the global bridge token. */
export async function openRunBridge(
  options: RunBridgeOptions,
  kind: 'model' | 'org'
): Promise<{ port: number; server: Server }> {
  const server = createServer(async (req, res) => {
    const fail = (status: number) => {
      if (!res.headersSent) res.writeHead(status);
      res.end();
    };
    const route = req.url ?? '';
    if (req.method !== 'POST' || req.headers.authorization !== 'Bearer ' + options.token) return fail(403);
    if (
      kind === 'org'
        ? route !== '/api/org-tool'
        : !['/v1/chat/completions', '/v1/responses', '/v1/messages'].includes(route)
    )
      return fail(404);
    try {
      let body = '';
      req.setEncoding('utf8');
      for await (const chunk of req) {
        body += String(chunk);
        if (body.length > 5 * 1024 * 1024) return fail(413);
      }
      const payload = JSON.parse(body) as Record<string, unknown>;
      if (kind === 'model') {
        if (typeof payload.model !== 'string' || !options.models.includes(payload.model)) return fail(403);
        const upstream = request(
          {
            host: '127.0.0.1',
            port: options.modelPort,
            path: route,
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer sk-aionui-gateway' },
          },
          (reply) => {
            res.writeHead(reply.statusCode ?? 502, {
              'content-type': reply.headers['content-type'] ?? 'application/json',
            });
            reply.on('error', () => res.destroy());
            reply.pipe(res);
          }
        );
        res.once('close', () => upstream.destroy());
        upstream.on('error', () => fail(502));
        upstream.end(body);
        return;
      }
      const { tool, args } = payload;
      if (
        typeof tool !== 'string' ||
        !['read_file', 'write_file', 'list_dir'].includes(tool) ||
        !args ||
        Array.isArray(args) ||
        typeof args !== 'object'
      )
        return fail(403);
      const response = await options.execute({ ...options.scope, tool, args: args as Record<string, unknown> });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(response));
    } catch {
      fail(400);
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Run bridge unavailable');
  }
  return { server, port: address.port };
}
