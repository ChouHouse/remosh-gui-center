// ssh-desk: Node entry, used by the Docker image (`node server/main.js`).
// Serves public/, /ws, /api/gate, /api/apps, /api/apps/<app>/modules, /api/stream/<ticket>,
// /pkg/<ticket>/<path> (an installed app package's files, see src/pkg-serve.js)
// and /download/mcp.py, /download/mcp.mjs (the MCP agents in agent/).
//
// Environment:
//   PORT           port to listen on (default 8080)
//   HOST           address to listen on (default 0.0.0.0, every interface;
//                  the local launcher, scripts/start-local.mjs, uses 127.0.0.1)
//   WEB_PASSWORD   access password asked before the SSH login screen
//   ALLOWED_HOSTS  optional comma-separated allowlist of SSH targets
import http from 'node:http';
import { createReadStream, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Session } from '../src/session.js';
import { createGate, handleGateApi } from '../src/gate.js';
import { serveStream } from '../src/streams.js';
import { servePackage } from '../src/pkg-serve.js';

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
// The MCP agents, offered on the login screen. Not behind the access password,
// so `curl -O <address>/download/mcp.py` works on the machine itself.
const AGENT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'agent');
const DOWNLOADS = {
  'mcp.py': { file: 'remogui_agent.py', type: 'text/x-python; charset=utf-8' },
  'mcp.mjs': { file: 'remogui-agent.mjs', type: 'text/javascript; charset=utf-8' },
};
const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || '0.0.0.0';
const env = { ALLOWED_HOSTS: process.env.ALLOWED_HOSTS || '', WEB_PASSWORD: process.env.WEB_PASSWORD || '' };
const gate = createGate(env.WEB_PASSWORD);

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png',
  '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.woff': 'font/woff', '.woff2': 'font/woff2', '.map': 'application/json', '.webmanifest': 'application/manifest+json',
};

// Behind cloudflared the visitor's address and scheme arrive in headers.
const clientIp = (req) => req.headers['cf-connecting-ip'] || req.socket.remoteAddress || 'unknown';
const isHttps = (req) => req.headers['x-forwarded-proto'] === 'https';

function serveStatic(req, res, pathname) {
  let rel;
  try {
    rel = normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
  } catch {
    rel = null;
  }
  let file = rel == null ? null : join(PUBLIC, rel || 'index.html');
  if (!file || (file !== PUBLIC && !file.startsWith(PUBLIC + sep))) return res.writeHead(400).end();
  let st;
  try {
    st = statSync(file);
    if (st.isDirectory()) st = statSync((file = join(file, 'index.html')));
  } catch {
    return res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
  }
  const etag = `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
  const headers = {
    'Content-Type': TYPES[extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': st.size,
    ETag: etag,
    // The app's own files are revalidated every time; the vendored editor and terminal rarely change.
    'Cache-Control': /^(vs|xterm|pyright|types)[/\\]/.test(rel) ? 'public, max-age=86400' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  };
  // The SDK client is loaded by app packages, whose frames have no origin of their own.
  if (rel === 'js/sdk/client.js') headers['Access-Control-Allow-Origin'] = '*';
  // A gzipped copy next to the file (made at build time for the big ones) goes
  // to browsers that accept it.
  const gz = /\bgzip\b/.test(req.headers['accept-encoding'] || '') && statSync(file + '.gz', { throwIfNoEntry: false });
  if (gz) {
    headers['Content-Encoding'] = 'gzip';
    headers['Content-Length'] = gz.size;
    headers.Vary = 'Accept-Encoding';
  }
  if (req.headers['if-none-match'] === etag) return res.writeHead(304, headers).end();
  res.writeHead(200, headers);
  if (req.method === 'HEAD') return res.end();
  createReadStream(gz ? file + '.gz' : file).pipe(res);
}

async function readBody(req, limit = 8192) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

// The apps that are installed: every folder in public/js/apps with an
// index.js. The page loads each of them, so adding an app is adding a folder.
const NAME = /^[a-z0-9][a-z0-9_-]*$/i;
// Folders in `dir` that hold an index.js.
function withIndex(dir) {
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && NAME.test(e.name) && statSync(join(dir, e.name, 'index.js'), { throwIfNoEntry: false })?.isFile())
    .map((e) => e.name)
    .sort();
}
const installedApps = () => withIndex(join(PUBLIC, 'js', 'apps'));

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname === '/api/gate') {
      const body = req.method === 'POST' ? await readBody(req) : undefined;
      if (body === null) return res.writeHead(413).end();
      const response = await handleGateApi(new Request(url, { method: req.method, headers: req.headers, body }), gate, { ip: clientIp(req), secure: isHttps(req) });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      return res.end(await response.text());
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return res.writeHead(405).end();
    // An app's add-on modules: the folders in js/apps/<app>/modules with an index.js.
    const mods = /^\/api\/apps\/([^/]+)\/modules$/.exec(url.pathname);
    if (mods) {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(NAME.test(mods[1]) ? withIndex(join(PUBLIC, 'js', 'apps', mods[1], 'modules')) : []));
    }
    if (url.pathname === '/api/apps') {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      return res.end(JSON.stringify(installedApps()));
    }
    const dl = /^\/download\/([a-z.]+)$/.exec(url.pathname);
    if (dl && Object.hasOwn(DOWNLOADS, dl[1])) {
      const { file, type } = DOWNLOADS[dl[1]];
      const path = join(AGENT_DIR, file);
      res.writeHead(200, {
        'content-type': type,
        'content-length': statSync(path).size,
        'content-disposition': `attachment; filename="${dl[1]}"`,
        'cache-control': 'no-cache',
        'x-content-type-options': 'nosniff',
      });
      if (req.method === 'HEAD') return res.end();
      return createReadStream(path).pipe(res);
    }
    // An installed app package's files, for the session holding the ticket
    // (no cookie check: the package's frame has no origin and sends none; the
    // ticket belongs to a session that passed the gate, see src/pkg-serve.js).
    const pkg = /^\/pkg\/([0-9a-f]{48})\/(.*)$/.exec(url.pathname);
    if (pkg) {
      const hostName = /^[\w.:[\]-]+$/.test(req.headers.host || '') ? req.headers.host : 'localhost';
      return await servePackage(req, res, pkg[1], pkg[2], `${isHttps(req) ? 'https' : 'http'}://${hostName}`);
    }
    // A file on the host, streamed for a player (see src/streams.js).
    const stream = /^\/api\/stream\/([0-9a-f]{48})$/.exec(url.pathname);
    if (stream) {
      if (!(await gate.check(req.headers.cookie))) return res.writeHead(401).end();
      return await serveStream(req, res, stream[1]);
    }
    serveStatic(req, res, url.pathname);
  } catch (err) {
    console.error('request failed:', err);
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 });
server.on('upgrade', async (req, socket, head) => {
  const refuse = (status, text) => socket.end(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\n\r\n`);
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname !== '/ws') return refuse(404, 'Not Found');
    // Only pages served by this same server may open the socket.
    const origin = req.headers.origin;
    if (origin && new URL(origin).host !== req.headers.host) return refuse(403, 'Forbidden');
    if (!(await gate.check(req.headers.cookie))) return refuse(401, 'Unauthorized');
    wss.handleUpgrade(req, socket, head, (ws) => new Session(ws, env));
  } catch {
    refuse(400, 'Bad Request');
  }
});

server.listen(PORT, HOST, () => {
  console.log(`ssh-desk listening on ${HOST === '0.0.0.0' ? '' : HOST}:${PORT}`);
  const localOnly = ['127.0.0.1', 'localhost', '::1'].includes(HOST);
  console.log(gate.required ? 'Access password (WEB_PASSWORD) is required.'
    : localOnly ? 'No access password: only this computer can reach this port.'
      : 'WARNING: WEB_PASSWORD is not set; anyone who can reach this port can use it.');
});
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => process.exit(0));
