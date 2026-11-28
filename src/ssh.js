// SSH plumbing: a helper that runs one command and captures its output.
import { Buffer } from 'node:buffer';
import { codeError } from './util.js';

export const CONNECT_TIMEOUT_MS = 20000;

// `stdin`, when given, is written to the command and closed (for secrets that
// must never appear on a command line).
export function execCapture(client, command, limit = 512 * 1024, timeoutMs = 15000, stdin = null) {
  return new Promise((resolve, reject) => {
    if (!client) return reject(codeError('not-connected', 'Not connected'));
    client.exec(command, (err, stream) => {
      if (err) return reject(codeError('exec-failed', err.message || 'Cannot run commands on this host'));
      const chunks = [];
      let size = 0;
      const timer = setTimeout(() => {
        stream.close();
        reject(codeError('timeout', 'Timed out'));
      }, timeoutMs);
      stream.on('data', (d) => {
        if (size < limit) chunks.push(d);
        size += d.length;
      });
      stream.stderr.on('data', () => {});
      if (stdin != null) stream.end(stdin);
      stream.on('close', () => {
        clearTimeout(timer);
        resolve(Buffer.concat(chunks).toString('utf8'));
      });
    });
  });
}

// Runs one command and gives back everything about it: { stdout, stderr, code }
// (code is null when the host did not say, e.g. the command was killed).
// Each stream keeps at most `limit` bytes; `truncated` says when more came.
export function execRun(client, command, { stdin = null, timeoutMs = 30000, limit = 1024 * 1024 } = {}) {
  return new Promise((resolve, reject) => {
    if (!client) return reject(codeError('not-connected', 'Not connected'));
    client.exec(command, (err, stream) => {
      if (err) return reject(codeError('exec-failed', err.message || 'Cannot run commands on this host'));
      const out = { stdout: [], stderr: [], size: { stdout: 0, stderr: 0 } };
      let truncated = false;
      const keep = (which) => (d) => {
        if (out.size[which] < limit) out[which].push(d);
        else truncated = true;
        out.size[which] += d.length;
      };
      const timer = setTimeout(() => {
        stream.close();
        reject(codeError('timeout', 'Timed out'));
      }, timeoutMs);
      stream.on('data', keep('stdout'));
      stream.stderr.on('data', keep('stderr'));
      stream.end(stdin ?? undefined); // no input: the command sees end of input at once
      stream.on('close', (code) => {
        clearTimeout(timer);
        const text = (which) => Buffer.concat(out[which]).subarray(0, limit).toString('utf8');
        resolve({ stdout: text('stdout'), stderr: text('stderr'), code: typeof code === 'number' ? code : null, truncated });
      });
    });
  });
}
