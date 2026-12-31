/**
 * WebUI static server.
 *
 * Serves out/renderer/ as the SPA and reverse-proxies /api/*, /ws, /api/stt/stream,
 * /login and /logout to aioncore. All auth goes to backend's aionui-auth crate;
 * /login and /logout are aionui-auth's top-level paths, the rest live under
 * /api/auth/*. /ws and /api/stt/stream are WebSocket/stream upgrades spliced at
 * TCP level; /api/stt/stream is the STT streaming endpoint.
 *
 * Design: Node native http + serve-handler. No Express. No business routes.
 */

import fs from 'node:fs/promises';
import http, { type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';
import net, { type Socket } from 'node:net';
import path from 'node:path';
import serveHandler from 'serve-handler';

export type StaticServerOptions = {
  staticDir: string;
  backendPort: number;
  orgRemotePort?: number;
  port?: number;
  allowRemote?: boolean;
  bindAddress?: string;
};

export type StaticServerHandle = {
  port: number;
  url: string;
  localUrl: string;
  networkUrl?: string;
  lanIP?: string;
  stop: () => Promise<void>;
};

const DEFAULT_PORT = 25808;

export type CompanionPwaManifest = {
  name: string;
  short_name: string;
  description: string;
  start_url: string;
  scope: string;
  display: 'standalone';
  orientation: 'portrait';
  theme_color: string;
  background_color: string;
  icons: Array<{ src: string; sizes: string; type: string; purpose: string }>;
};

export type WebUiPwaManifest = CompanionPwaManifest;

/** Build installable Android/Chrome Web App Manifest for the full Shiraj Agent WebUI (`/`). */
export function buildWebUiPwaManifest(): WebUiPwaManifest {
  return {
    name: 'Shiraj Agent',
    short_name: 'Shiraj Agent',
    description: 'Shiraj Agent WebUI for mobile and desktop browsers.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    theme_color: '#4E5969',
    background_color: '#0F172A',
    icons: [
      {
        src: '/pwa/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any maskable',
      },
      {
        src: '/pwa/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any maskable',
      },
      {
        src: '/m/icon.svg',
        sizes: 'any',
        type: 'image/svg+xml',
        purpose: 'any',
      },
    ],
  };
}

/** Build installable Android/Chrome Web App Manifest for the `/m` Mobile Companion PWA. */
export function buildPwaManifest(): CompanionPwaManifest {
  return {
    name: 'AionUi 2027 Companion',
    short_name: 'AionUi 2027',
    description: 'Mobile & Smartwatch Companion for AionUi 2027 Life & Business OS',
    start_url: '/m',
    scope: '/',
    display: 'standalone',
    orientation: 'portrait',
    theme_color: '#0F172A',
    background_color: '#090D16',
    icons: [
      {
        src: '/m/icon.svg',
        sizes: 'any',
        type: 'image/svg+xml',
        purpose: 'any maskable',
      },
    ],
  };
}

/** Build offline app-shell Service Worker for `/m/sw.js` (network-first for `/api/*`, never caches auth). */
export function buildPwaServiceWorkerScript(): string {
  return [
    "const CACHE_NAME = 'aionui-2027-companion-shell-v2';",
    "const SHELL_ASSETS = ['/m', '/m/manifest.webmanifest', '/m/icon.svg'];",
    '',
    "self.addEventListener('install', (event) => {",
    '  event.waitUntil(',
    '    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())',
    '  );',
    '});',
    '',
    "self.addEventListener('activate', (event) => {",
    '  event.waitUntil(',
    '    caches.keys().then((keys) =>',
    '      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))',
    '    ).then(() => self.clients.claim())',
    '  );',
    '});',
    '',
    "self.addEventListener('fetch', (event) => {",
    '  const req = event.request;',
    "  if (req.method !== 'GET') return;",
    '  const url = new URL(req.url);',
    '  // Never cache API calls, auth endpoints, QR login links, or requests bearing credentials/tokens.',
    "  if (url.pathname.startsWith('/api/') || url.pathname === '/login' || url.pathname === '/logout' || url.pathname === '/qr-login' || url.pathname === '/qr-login/' || req.headers.has('authorization')) {",
    '    event.respondWith(fetch(req));',
    '    return;',
    '  }',
    '  event.respondWith(',
    '    fetch(req)',
    '      .then((res) => {',
    "        if (res && res.status === 200 && res.type === 'basic') {",
    '          const copy = res.clone();',
    '          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => undefined);',
    '        }',
    '        return res;',
    '      })',
    "      .catch(() => caches.match(req).then((hit) => hit || caches.match('/m')))",
    '  );',
    '});',
    '',
  ].join('\n');
}

const PWA_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="112" fill="#0F172A"/>
  <circle cx="256" cy="256" r="154" fill="none" stroke="#38BDF8" stroke-width="28"/>
  <path d="M180 326 L256 154 L332 326 M206 274 H306" fill="none" stroke="#F8FAFC" stroke-width="28" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

// Ranges that are non-internal IPv4 yet never a reachable LAN address, so we
// must never advertise them as the WebUI access URL even when they are the only
// non-loopback interface present:
//   169.254.0.0/16  link-local / APIPA (host got no DHCP lease)
//   198.18.0.0/15   RFC 2544 benchmarking range — handed out by utility tunnels
//                   such as Cloudflare WARP; this is the address that showed up
//                   on a multi-NIC machine instead of the real LAN IP.
const isUnreachableLanRange = (addr: string): boolean => addr.startsWith('169.254.') || /^198\.(18|19)\./.test(addr);

// Rank candidate LAN addresses by how likely they are the network the user
// actually reaches the desktop on. Lower is better. Private (RFC 1918) home /
// office ranges win over anything else; 192.168/16 is the most common LAN, then
// the 172.16/12 block, then 10/8 (frequently carved up by VPNs / corp routing).
const rankLanCandidate = (addr: string): number => {
  if (addr.startsWith('192.168.')) return 0;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(addr)) return 1;
  if (addr.startsWith('10.')) return 2;
  return 3;
};

// Pick the best LAN IPv4 to advertise. Pure over the interface map so it can be
// unit-tested against real multi-NIC layouts. Iterating and returning the first
// non-internal hit (the old behavior) picks whatever the OS lists first, which
// on a multi-NIC box can be a VPN / benchmark adapter rather than the LAN.
export function pickLanIP(nets: ReturnType<typeof networkInterfaces>): string | null {
  const candidates: string[] = [];
  for (const name of Object.keys(nets)) {
    for (const iface of nets[name] || []) {
      if (iface.family !== 'IPv4' || iface.internal) continue;
      if (isUnreachableLanRange(iface.address)) continue;
      candidates.push(iface.address);
    }
  }
  // Stable sort keeps OS interface order among equally-ranked addresses (e.g. a
  // physical NIC listed before a VPN when both are 10/8).
  candidates.sort((a, b) => rankLanCandidate(a) - rankLanCandidate(b));
  return candidates[0] ?? null;
}

function getLanIP(): string | null {
  return pickLanIP(networkInterfaces());
}

function isRemoteClient(req: IncomingMessage): boolean {
  if (req.headers['x-remote-session'] === 'true' || req.headers['x-remote-client'] === 'true') {
    return true;
  }
  const addr = req.socket.remoteAddress;
  if (!addr) return false;
  return addr !== '127.0.0.1' && addr !== '::1' && addr !== '::ffff:127.0.0.1';
}

function forwardToBackend(req: IncomingMessage, res: ServerResponse, backendPort: number, bufferedBody?: Buffer): void {
  const headers: http.IncomingHttpHeaders = { ...req.headers, host: `127.0.0.1:${backendPort}` };
  if (bufferedBody !== undefined) {
    headers['content-length'] = String(bufferedBody.length);
    delete headers['transfer-encoding'];
  }
  const options: http.RequestOptions = {
    hostname: '127.0.0.1',
    port: backendPort,
    path: req.url,
    method: req.method,
    headers,
  };
  const proxy = http.request(options, (proxyRes) => {
    res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
    proxyRes.pipe(res);
  });
  proxy.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'BACKEND_UNREACHABLE' }));
    } else {
      res.destroy();
    }
  });
  if (bufferedBody && bufferedBody.length > 0) {
    proxy.write(bufferedBody);
    proxy.end();
  } else {
    req.pipe(proxy);
  }
}

// Max bytes we peek before forcing a routing decision. An HTTP request-line
// on its own is typically < 100 bytes; a full header block is < 2 KB. If we
// haven't seen a newline after 4 KB the client is sending something weird —
// hand it to the internal HTTP server and let it return 400.
const PEEK_LIMIT_BYTES = 4096;

/**
 * Splice `client` to a TCP endpoint on `targetPort`. Any bytes already read
 * from `client` during peek are replayed to the upstream as the first write,
 * so the endpoint sees the full HTTP request as-sent.
 */
function spliceToTcpEndpoint(client: Socket, targetPort: number, initialBytes: Buffer): void {
  client.setNoDelay(true);
  client.setKeepAlive(true);
  client.setTimeout(0);
  // The peek phase left `client` in flowing mode (it had a 'data' listener),
  // but that listener is now removed and the real consumer — `client.pipe(upstream)`
  // — is only wired inside the async 'connect' handler below. Pause here so any
  // body bytes arriving in the gap are buffered by the socket instead of being
  // dropped for lack of a consumer; `pipe()` resumes the socket once connected.
  // Without this, large/buffered uploads (e.g. reverse-proxied POST bodies that
  // span multiple TCP segments) lose their tail bytes and the backend hangs
  // forever waiting for the missing Content-Length (issue #4058).
  client.pause();
  const upstream = net.connect({ host: '127.0.0.1', port: targetPort });
  upstream.setNoDelay(true);
  upstream.setKeepAlive(true);
  upstream.once('connect', () => {
    if (initialBytes.length > 0) upstream.write(initialBytes);
    upstream.pipe(client);
    client.pipe(upstream);
  });
  const tearDown = (): void => {
    client.destroy();
    upstream.destroy();
  };
  upstream.on('error', tearDown);
  client.on('error', tearDown);
  upstream.on('close', tearDown);
  client.on('close', tearDown);
}

/**
 * Decide routing from the first chunk of an incoming HTTP connection:
 *  - `true`  → `GET /ws[...] HTTP/1.x` or `GET /api/stt/stream[...] HTTP/1.x` (WebSocket/stream upgrades), splice to backend
 *  - `false` → any other HTTP method / path, hand to internal HTTP server
 *  - `null`  → need more bytes (no CRLF yet)
 *
 * We only check the request-line; `Upgrade: websocket` is not strictly
 * required — the backend will reject a non-upgrade GET on these paths on its own.
 * Keeping the rule simple means we can decide after the first ~50 bytes
 * instead of waiting for the full header block.
 */
function peekWsRoute(buf: Buffer): boolean | null {
  const newlineIdx = buf.indexOf(0x0a); // \n
  if (newlineIdx < 0) return null;
  const firstLine = buf.slice(0, newlineIdx).toString('ascii');
  return /^GET\s+\/(?:ws|api\/stt\/stream)(?:\?[^\s]*)?\s+HTTP\/1\.[01]\r?$/.test(firstLine);
}

export async function startStaticServer(opts: StaticServerOptions): Promise<StaticServerHandle> {
  const port = opts.port ?? DEFAULT_PORT;
  const allowRemote = opts.allowRemote === true;
  const host = opts.bindAddress ?? (allowRemote ? '0.0.0.0' : '127.0.0.1');

  // The HTTP server listens only on loopback — user traffic hits the outer
  // net.Server first. We route to this server for everything except WS
  // upgrades and STT stream upgrades, which go straight to the backend via a raw TCP splice.
  //
  // Why two listeners instead of using `http.Server`'s native `upgrade` event:
  // bun 1.3's http-compat layer does not faithfully forward writes on the
  // socket delivered to the `upgrade` handler, so the backend's 101 response
  // never reaches the browser (see #2824). Making the outer listener pure
  // TCP avoids touching that code path on both bun and node.
  const http_server: Server = http.createServer(async (req, res) => {
    try {
      if (!req.url || !req.method) {
        res.writeHead(400).end();
        return;
      }

      const urlPath = req.url.split('?')[0];

      // Full Shiraj Agent WebUI PWA manifest (uses staticDir/manifest.webmanifest when present)
      if (req.method === 'GET' && urlPath === '/manifest.webmanifest') {
        let body: string;
        try {
          body = await fs.readFile(path.join(opts.staticDir, 'manifest.webmanifest'), 'utf-8');
        } catch {
          body = JSON.stringify(buildWebUiPwaManifest(), null, 2);
        }
        res.writeHead(200, {
          'content-type': 'application/manifest+json; charset=utf-8',
          'cache-control': 'no-cache',
        });
        res.end(body);
        return;
      }

      // 2027 Companion PWA manifest (/m)
      if (req.method === 'GET' && urlPath === '/m/manifest.webmanifest') {
        res.writeHead(200, {
          'content-type': 'application/manifest+json; charset=utf-8',
          'cache-control': 'no-cache',
        });
        res.end(JSON.stringify(buildPwaManifest(), null, 2));
        return;
      }

      if (req.method === 'GET' && urlPath === '/m/sw.js') {
        res.writeHead(200, {
          'content-type': 'application/javascript; charset=utf-8',
          'cache-control': 'no-cache',
          'service-worker-allowed': '/',
        });
        res.end(buildPwaServiceWorkerScript());
        return;
      }

      if (req.method === 'GET' && urlPath === '/m/icon.svg') {
        res.writeHead(200, {
          'content-type': 'image/svg+xml; charset=utf-8',
          'cache-control': 'public, max-age=86400',
        });
        res.end(PWA_ICON_SVG);
        return;
      }

      // /api/org-remote/* — reverse proxy to Electron Main Process Org Remote Server
      if (req.url.startsWith('/api/org-remote/') || req.url.startsWith('/api/org-remote?')) {
        if (!opts.orgRemotePort) {
          res.writeHead(503, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({ error: 'ORG_REMOTE_UNAVAILABLE', message: 'Organization remote server is not active.' })
          );
          return;
        }
        forwardToBackend(req, res, opts.orgRemotePort);
        return;
      }

      // /api/* — reverse proxy to backend (includes /api/auth/*).
      // /login, /logout, and /qr-login are aionui-auth's top-level auth endpoints: proxy them too
      // so WebUI browser clients reach the backend without a path-rewrite.
      if (
        req.url.startsWith('/api/') ||
        req.url.startsWith('/api?') ||
        urlPath === '/login' ||
        urlPath === '/logout' ||
        urlPath === '/qr-login' ||
        urlPath === '/qr-login/'
      ) {
        // Normalize POST /api/auth/qr-login body: aioncore's QrLoginRequest expects
        // snake_case `qr_token`, whereas aioncore's own /qr-login HTML page and legacy
        // clients send `qrToken` (or `token`). Rewrite cleanly up to 16 KB.
        if (req.method === 'POST' && urlPath === '/api/auth/qr-login') {
          const MAX_QR_BODY_BYTES = 16 * 1024;
          const chunks: Buffer[] = [];
          let totalBytes = 0;
          let oversized = false;
          for await (const chunk of req) {
            const buf = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer);
            totalBytes += buf.length;
            if (totalBytes > MAX_QR_BODY_BYTES) {
              oversized = true;
              break;
            }
            chunks.push(buf);
          }
          if (oversized) {
            req.resume();
            res.writeHead(413, {
              'content-type': 'application/json',
              connection: 'close',
            });
            res.end(JSON.stringify({ success: false, error: 'Payload too large', code: 'PAYLOAD_TOO_LARGE' }), () => {
              req.destroy();
            });
            return;
          }
          let bodyBuffer = Buffer.concat(chunks);
          try {
            const parsed = JSON.parse(bodyBuffer.toString('utf-8')) as Record<string, unknown> | null;
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && typeof parsed.qr_token !== 'string') {
              const alias =
                typeof parsed.qrToken === 'string'
                  ? parsed.qrToken
                  : typeof parsed.token === 'string'
                    ? parsed.token
                    : null;
              if (alias !== null) {
                bodyBuffer = Buffer.from(JSON.stringify({ qr_token: alias }), 'utf-8');
              }
            }
          } catch {
            // Forward malformed JSON untouched so backend returns its standard 400.
          }
          forwardToBackend(req, res, opts.backendPort, bodyBuffer);
          return;
        }

        if (req.url.includes('/confirmations/') && req.url.endsWith('/confirm') && isRemoteClient(req)) {
          // Inspect body and headers for remote approval permissions
          const chunks: Buffer[] = [];
          for await (const chunk of req) {
            chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer));
          }
          const bodyBuffer = Buffer.concat(chunks);
          let bodyObj: {
            action_context?: { category?: string; isOutsideWorkspace?: boolean };
            actionContext?: { category?: string; isOutsideWorkspace?: boolean };
            data?: { action_context?: { category?: string; isOutsideWorkspace?: boolean } };
            profileConfig?: { profile?: unknown };
            autonomyProfile?: { profile?: unknown };
          } | null = null;
          try {
            bodyObj = JSON.parse(bodyBuffer.toString('utf-8')) as typeof bodyObj;
          } catch {
            // Ignore parse errors on malformed payloads
          }

          const actionCategory =
            req.headers['x-action-category'] ||
            bodyObj?.action_context?.category ||
            bodyObj?.actionContext?.category ||
            bodyObj?.data?.action_context?.category;

          const isOutside =
            req.headers['x-action-outside'] === 'true' ||
            bodyObj?.action_context?.isOutsideWorkspace ||
            bodyObj?.actionContext?.isOutsideWorkspace ||
            bodyObj?.data?.action_context?.isOutsideWorkspace;

          const profile =
            req.headers['x-autonomy-profile'] || bodyObj?.profileConfig?.profile || bodyObj?.autonomyProfile || 'ask';

          // NEVER auto-approve categories: publish, spend, credentials, delete outside workspace
          const isNeverAuto =
            actionCategory === 'publish' ||
            actionCategory === 'spend' ||
            actionCategory === 'credentials' ||
            (actionCategory === 'file_delete' && isOutside);

          // If action is forbidden or exceeds profile permissions for remote session
          const isForbidden = isNeverAuto || (profile !== 'autopilot' && isOutside);

          if (isForbidden) {
            res.writeHead(403, { 'content-type': 'application/json' });
            res.end(
              JSON.stringify({
                error: 'REMOTE_APPROVAL_FORBIDDEN',
                message: 'Remote sessions cannot approve actions that the profile forbids',
              })
            );
            return;
          }

          forwardToBackend(req, res, opts.backendPort, bodyBuffer);
          return;
        }

        forwardToBackend(req, res, opts.backendPort);
        return;
      }

      // static files + SPA fallback
      await serveHandler(req, res, {
        public: opts.staticDir,
        rewrites: [{ source: '**', destination: '/index.html' }],
      });
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'INTERNAL_ERROR' }));
      } else {
        res.destroy();
      }
    }
  });

  // Internal HTTP server — 127.0.0.1 ephemeral port, never visible to the user.
  await new Promise<void>((resolve, reject) => {
    http_server.once('error', reject);
    http_server.listen(0, '127.0.0.1', () => {
      http_server.off('error', reject);
      resolve();
    });
  });
  const internalPort = (http_server.address() as { port: number } | null)?.port;
  if (!internalPort) {
    throw new Error('internal HTTP server failed to bind to a port');
  }

  // User-facing listener: inspect the first line of every TCP connection and
  // route to either the backend (for /ws and /api/stt/stream upgrades) or the internal HTTP
  // server (everything else). Both routes use raw TCP splice — no reliance
  // on http.Server's upgrade event.
  const tcp_server = net.createServer((client: Socket) => {
    let peeked = Buffer.alloc(0);
    let settled = false;
    const cleanup = (): void => {
      if (settled) return;
      settled = true;
      client.removeListener('data', onData);
      client.removeListener('error', onEarlyError);
      client.removeListener('end', onEarlyEnd);
    };
    const onData = (chunk: Buffer): void => {
      peeked = Buffer.concat([peeked, chunk]);
      const decision = peekWsRoute(peeked);
      if (decision === null && peeked.length < PEEK_LIMIT_BYTES) return;
      cleanup();
      const target = decision === true ? opts.backendPort : internalPort;
      spliceToTcpEndpoint(client, target, peeked);
    };
    const onEarlyError = (): void => {
      cleanup();
      client.destroy();
    };
    const onEarlyEnd = (): void => {
      // Client closed before we saw a request line — nothing to route.
      cleanup();
      client.destroy();
    };
    client.on('data', onData);
    client.on('error', onEarlyError);
    client.on('end', onEarlyEnd);
  });

  await new Promise<void>((resolve, reject) => {
    tcp_server.once('error', reject);
    tcp_server.listen(port, host, () => {
      tcp_server.off('error', reject);
      resolve();
    });
  });

  const actualPort = (tcp_server.address() as { port: number } | null)?.port ?? port;
  const lanIP = allowRemote ? (getLanIP() ?? undefined) : undefined;
  const localUrl = `http://127.0.0.1:${actualPort}`;
  const networkUrl = lanIP ? `http://${lanIP}:${actualPort}` : undefined;

  return {
    port: actualPort,
    url: networkUrl ?? localUrl,
    localUrl,
    networkUrl,
    lanIP,
    stop: () =>
      new Promise<void>((resolve) => {
        tcp_server.close(() => {
          http_server.close(() => resolve());
        });
      }),
  };
}

export async function stopStaticServer(handle: StaticServerHandle): Promise<void> {
  await handle.stop();
}
