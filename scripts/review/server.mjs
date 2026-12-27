// An AEON of its own for an experiment: the real program on a folder of data, spoken to over HTTP like a page or an AI.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// A module of the AEON in this folder, which may be an earlier one.
export const loadFrom = (program, file) => import(pathToFileURL(path.resolve(program, file)).href);

export class Refused extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// How a page and an AI speak to an AEON. send: ({ method, path, headers, body }) => { status, bytes }
export function speak(origin, send) {
  async function answer(call) {
    const { status, bytes } = await send(call);
    const body = JSON.parse(bytes);
    if (status !== 200) throw new Refused(`${call.method} ${call.path}: ${status} ${body.error?.code} ${body.error?.message}`, status, body.error?.code);
    return body;
  }
  return {
    api: (method, path, body) => answer({ method, path: `/api${path}`, body, headers: { origin, 'x-aeon': '1' } }),
    agent: (key, operation, body = {}) => answer({ method: 'POST', path: `/agent/v1/${operation}`, body, headers: { authorization: `Bearer ${key}` } }),
  };
}

function send(connections, { port, method, path, headers, body }) {
  const text = body === undefined ? '' : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const request = http.request({ agent: connections, host: '127.0.0.1', port, method, path, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(text), ...headers } }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk)).on('error', reject)
        .on('end', () => (response.complete ? resolve({ status: response.statusCode, headers: response.headers, bytes: Buffer.concat(chunks) }) : reject(new Error('cut off'))));
    });
    request.on('error', reject).end(text);
  });
}

// program: the folder of the AEON to start, by default this one. watch: a module to load into it first.
export async function startAeon({ data, port, program = '.', watch, env = {} }) {
  const url = `http://127.0.0.1:${port}`;
  const said = [];
  const server = spawn(process.execPath, [...(watch ? ['--import', watch] : []), 'scripts/dev.mjs'], {
    cwd: program, env: { ...process.env, AEON_PORT: String(port), AEON_DATA: data, AEON_MODE: '', ...env }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  server.stderr.on('data', (text) => said.push(String(text)));
  const gone = once(server, 'exit');
  const heard = await Promise.race([once(server.stdout, 'data').then(String), gone.then(() => '')]);
  if (!heard.includes('已啟動')) throw new Error(`AEON did not start: ${heard}${said.join('')}`);
  const connections = new http.Agent({ keepAlive: true });

  async function end(signal) {
    server.kill(signal);
    await gone;
    connections.destroy();
  }

  return {
    url, server, said, ...speak(url, (call) => send(connections, { port, ...call })),
    read: (path, tag) => send(connections, { port, method: 'GET', path: `/api${path}`, headers: tag ? { 'if-none-match': tag } : {} }),
    stop: () => end('SIGTERM'),
    // Like pulling the plug on the program: it is not asked, and nothing is put away.
    kill: () => end('SIGKILL'),
  };
}
