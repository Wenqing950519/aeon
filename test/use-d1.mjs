// Loaded with --import: every test file of this run then uses D1, see engine.mjs.
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.env.AEON_ENGINE = 'd1';

// workerd may be refused the user's temporary folder (seen inside packaged Windows apps), so it gets one here.
// A short name on purpose: Windows stops at 260 characters, and past 98 for this folder the simulated
// rate limiter answers 500. That leaves 89 characters for the folder the project is in.
const temporary = fileURLToPath(new URL('../.local/t', import.meta.url));
mkdirSync(temporary, { recursive: true });
for (const name of ['TMP', 'TEMP', 'TMPDIR']) process.env[name] = temporary;
