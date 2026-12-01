// Runs Remogui on this computer without Docker (start.sh / start.bat call this).
//
//   node scripts/start-local.mjs [--port 8080] [--lan] [--password <pw>] [--no-open]
//
// The first time (and after an update changes package-lock.json) it installs
// the packages and copies the editor / terminal files into public/, then
// starts server/main.js and opens the browser.
//
// By default the server listens on 127.0.0.1 only: no other computer can reach
// it, so no access password is needed. --lan listens on every interface, for
// other computers on the network; it then always asks for an access password
// (the one given, WEB_PASSWORD, or a new random one printed here).
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const WIN = process.platform === 'win32';
const NEED_NODE = [22, 13]; // node:sqlite (the SQLite viewer) needs 22.13 or newer
const STAMP = join(ROOT, 'node_modules', '.remogui-installed');

const say = (text) => console.log(`[Remogui] ${text}`);
const fail = (text) => {
  console.error(`[Remogui] ${text}`);
  process.exit(1);
};

function usage() {
  console.log(`Remogui on this computer, without Docker.

  start.sh  [options]        (Linux, macOS)
  start.bat [options]        (Windows)

Options:
  --port <n>         port to use (default 8080; the next free one if it is taken)
  --lan              let other computers on the network in (asks for an access password)
  --password <pw>    the access password (also: environment variable WEB_PASSWORD)
  --no-open          do not open the browser
  --help             this text

Stop it with Ctrl+C.`);
}

function parseArgs(argv) {
  const opts = { port: Number(process.env.PORT) || 8080, lan: false, password: process.env.WEB_PASSWORD || '', open: true, portGiven: !!process.env.PORT };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v == null || v.startsWith('--')) fail(`${a} needs a value (see --help)`);
      return v;
    };
    if (a === '--help' || a === '-h' || a === '/?') {
      usage();
      process.exit(0);
    } else if (a === '--port') {
      opts.port = Number(value());
      opts.portGiven = true;
      if (!Number.isInteger(opts.port) || opts.port < 1 || opts.port > 65535) fail('--port must be a number from 1 to 65535');
    } else if (a === '--lan') opts.lan = true;
    else if (a === '--password') opts.password = value();
    else if (a === '--no-open') opts.open = false;
    else fail(`Unknown option: ${a} (see --help)`);
  }
  return opts;
}

function checkNode() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major > NEED_NODE[0] || (major === NEED_NODE[0] && minor >= NEED_NODE[1])) return;
  fail(`Node.js ${NEED_NODE.join('.')} or newer is needed; this is ${process.versions.node}.
           Get the LTS version from https://nodejs.org/${WIN ? '\n           or run: winget install OpenJS.NodeJS.LTS' : ''}`);
}

// npm through the shell on Windows: npm is npm.cmd there, and Node runs .cmd files only through cmd.exe.
function npm(args) {
  const r = spawnSync(WIN ? 'npm.cmd' : 'npm', args, { cwd: ROOT, stdio: 'inherit', shell: WIN });
  if (r.error) fail(`Cannot run npm: ${r.error.message}`);
  return r.status === 0;
}

const lockHash = () => createHash('sha256').update(readFileSync(join(ROOT, 'package-lock.json'))).digest('hex');

// Installs the packages when they are missing or package-lock.json changed, then copies the assets.
function prepare() {
  const want = lockHash();
  const have = existsSync(STAMP) ? readFileSync(STAMP, 'utf8').trim() : '';
  const assetsThere = ['vs', 'xterm', 'pyright'].every((d) => existsSync(join(ROOT, 'public', d)));
  if (have === want && assetsThere) return;
  if (have !== want) {
    say(have ? 'The packages changed: installing them again…' : 'First start: installing the packages (a few minutes)…');
    // dev packages too: the Python checker's files come from one of them
    if (!npm(['ci', '--include=dev', '--no-audit', '--no-fund'])) fail('Installing the packages failed (see above). Check the network and try again.');
  }
  say('Copying the editor and terminal files…');
  if (!npm(['run', 'assets'])) fail('Copying the editor files failed (see above).');
  writeFileSync(STAMP, want + '\n');
}

const portFree = (port, host) => new Promise((resolve) => {
  const probe = net.createServer();
  probe.once('error', () => resolve(false));
  probe.once('listening', () => probe.close(() => resolve(true)));
  probe.listen(port, host);
});

async function pickPort(opts, host) {
  if (await portFree(opts.port, host)) return opts.port;
  if (opts.portGiven) fail(`Port ${opts.port} is in use. Choose another with --port.`);
  for (let p = opts.port + 1; p < opts.port + 20; p++) if (await portFree(p, host)) return p;
  fail(`Ports ${opts.port}–${opts.port + 19} are all in use. Choose one with --port.`);
}

function openBrowser(url) {
  const [cmd, args] = WIN ? ['cmd', ['/c', 'start', '""', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsVerbatimArguments: WIN });
    child.on('error', () => say(`Open ${url} in your browser.`));
    child.unref();
  } catch {
    say(`Open ${url} in your browser.`);
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  checkNode();
  prepare();
  const host = opts.lan ? '0.0.0.0' : '127.0.0.1';
  const port = await pickPort(opts, host);
  let password = opts.password;
  if (opts.lan && !password) password = randomBytes(9).toString('base64url');

  const url = `http://localhost:${port}/`;
  const server = spawn(process.execPath, [join(ROOT, 'server', 'main.js')], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, PORT: String(port), HOST: host, WEB_PASSWORD: password, NODE_ENV: 'production' },
  });
  let opened = false;
  server.stdout.on('data', (chunk) => {
    process.stdout.write(chunk);
    // the server's last start-up line says whether a password is asked
    if (opened || !/Access password|No access password|WEB_PASSWORD is not set/.test(String(chunk))) return;
    opened = true;
    console.log('');
    say(`Running at ${url}`);
    if (opts.lan) say(`Other computers: http://<this computer's address>:${port}/`);
    if (password && !opts.password) say(`Access password: ${password}`);
    else if (password) say('The access password is the one you gave.');
    say('Stop it with Ctrl+C.');
    if (opts.open) openBrowser(url);
  });
  server.on('exit', (code, signal) => process.exit(signal ? 0 : code ?? 0));
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.kill(sig));
}

main();
