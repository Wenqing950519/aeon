// Which address the local server gets. Found out before the data is opened, so that a second start never touches the data
// of the one that is running.
import { createServer } from 'node:net';

const HOST = '127.0.0.1';
const TRIED = 10;
// Windows also refuses ports it keeps for itself.
const NOT_OURS = ['EADDRINUSE', 'EACCES'];

const isFree = (port) => new Promise((resolve, reject) => {
  const probe = createServer();
  probe.once('error', (error) => (NOT_OURS.includes(error.code) ? resolve(false) : reject(error)));
  probe.listen(port, HOST, () => probe.close(() => resolve(true)));
});

async function isAeon(port) {
  try {
    const response = await fetch(`http://${HOST}:${port}/api/admin/session`, { signal: AbortSignal.timeout(2_000) });
    return 'setup_needed' in await response.json();
  } catch {
    return false;
  }
}

// chosen: the port somebody asked for, which is not replaced by another. Without one, the next free port will do.
// state: 'free', 'running' when AEON itself answers there, or 'taken' when nothing is left to try.
export async function findAddress({ chosen, usual }) {
  const ports = chosen ? [chosen] : Array.from({ length: TRIED }, (_, index) => usual + index);
  for (const port of ports) {
    if (await isFree(port)) return { port, state: 'free' };
    if (await isAeon(port)) return { port, state: 'running' };
  }
  return { port: ports[0], state: 'taken' };
}
