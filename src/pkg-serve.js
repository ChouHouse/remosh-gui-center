// Serving an installed app package (.rgapp) to the browser, from the host.
//
// The packages app (server/apps/packages) asks for a ticket for one package
// and one session (openPackageFiles); the page then points a sandboxed iframe
// at /pkg/<ticket>/, which is a generated runner page, and the package's own
// files load from /pkg/<ticket>/<path>, read from the host over SFTP each time.
// Nothing of a package ever runs on this server: its files are only sent.
//
// The iframe has an opaque origin (sandbox without allow-same-origin), so its
// requests carry no cookies and module scripts are fetched with CORS: every
// /pkg/ response says Access-Control-Allow-Origin: *. The ticket itself is the
// key (random, tied to a connected session, dropped when the session ends).
// Every /pkg/ response also carries a Content-Security-Policy that keeps the
// frame off the network except for its own files and the SDK client.
import { randomBytes } from 'node:crypto';
import { call, typeOf } from './util.js';

const PER_SESSION = 32; // older tickets of a session are dropped beyond this
const MAX_FILE = 20 * 1024 * 1024;
const tickets = new Map(); // ticket -> { session, dir, runner }

const TYPES = {
  js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8',
  json: 'application/json; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  gif: 'image/gif', webp: 'image/webp', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf',
  txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', wasm: 'application/wasm',
  mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', mp4: 'video/mp4', webm: 'video/webm',
};

// A path inside a package: plain segments only (checked again here, whatever
// the install step let in).
export const SAFE_SEGMENT = /^[A-Za-z0-9_@+-][A-Za-z0-9_.@+ -]{0,99}$/;
export const safeRelPath = (rel) => typeof rel === 'string' && rel.length <= 400 && rel.split('/').every((s) => SAFE_SEGMENT.test(s) && s !== '..');

const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// JSON inside <script type="application/json">: nothing may close the element.
const jsonInHtml = (v) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');

function runnerHtml({ manifest, init, hasStyle }) {
  return `<!doctype html>
<html lang="${escHtml(init.lang || 'zh-TW')}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escHtml(manifest.name)}</title>
<script type="application/json" id="remogui-init">${jsonInHtml(init)}</script>
<script type="module" src="/js/sdk/client.js"></script>
${hasStyle ? '<link rel="stylesheet" href="style.css">\n' : ''}<script type="module" src="${escHtml(manifest.entry)}"></script>
</head>
<body></body>
</html>
`;
}

// The ticket for one package, for this session. `dir` is the package's folder
// on the host; `init` is what the SDK client starts with (app, session, lang …).
export function openPackageFiles(session, { dir, manifest, init, hasStyle }) {
  const mine = [...tickets].filter(([, t]) => t.session === session);
  for (const [old] of mine.slice(0, Math.max(0, mine.length - PER_SESSION + 1))) tickets.delete(old);
  const ticket = randomBytes(24).toString('hex');
  tickets.set(ticket, { session, dir, runner: runnerHtml({ manifest, init, hasStyle }) });
  return { ticket, url: `/pkg/${ticket}/` };
}

export function closePackageFiles(session, url) {
  const ticket = /\/pkg\/([0-9a-f]{48})\//.exec(String(url || ''))?.[1];
  if (ticket && tickets.get(ticket)?.session === session) tickets.delete(ticket);
}

export function dropPackageFiles(session) {
  for (const [ticket, t] of tickets) if (t.session === session) tickets.delete(ticket);
}

// What the frame may load: its own files and the SDK client, nothing else.
export function packagePolicy(origin, ticket) {
  const own = `${origin}/pkg/${ticket}/`;
  return [
    "default-src 'none'",
    `script-src ${own} ${origin}/js/sdk/client.js`,
    `style-src ${own} 'unsafe-inline'`,
    `img-src ${own} data: blob:`,
    `font-src ${own} data:`,
    `media-src ${own} data: blob:`,
    `connect-src ${own}`,
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${origin}`,
    'sandbox allow-scripts', // even when opened on its own, the page gets no origin of its own
  ].join('; ');
}

// GET /pkg/<ticket>/<rel>; an empty rel (or __runner.html) is the runner page.
// `origin` is this server's address as the browser sees it (for the policy).
export async function servePackage(req, res, ticket, rel, origin) {
  const t = tickets.get(ticket);
  const sftp = t?.session.sftp;
  const headers = {
    'Access-Control-Allow-Origin': '*',
    'Content-Security-Policy': packagePolicy(origin, ticket),
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  };
  const notFound = () => res.writeHead(404, { ...headers, 'Content-Type': 'text/plain' }).end('Not found');
  if (!sftp) return notFound();
  if (rel === '' || rel === '__runner.html') {
    const body = Buffer.from(t.runner, 'utf8');
    res.writeHead(200, { ...headers, 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': body.length });
    return res.end(req.method === 'HEAD' ? undefined : body);
  }
  let path;
  try {
    path = decodeURIComponent(rel);
  } catch {
    return notFound();
  }
  if (!safeRelPath(path)) return notFound();
  const file = `${t.dir}/${path}`;
  let data;
  try {
    const st = await call(sftp, 'stat', file);
    if (typeOf(st) !== 'file' || st.size > MAX_FILE) return notFound();
    data = await call(sftp, 'readFile', file);
  } catch {
    return notFound();
  }
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  res.writeHead(200, { ...headers, 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Content-Length': data.length });
  res.end(req.method === 'HEAD' ? undefined : data);
}
