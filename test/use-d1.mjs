// Loaded with --import: every test file of this run then uses D1, see engine.mjs.
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.env.AEON_ENGINE = 'd1';

// workerd may be refused the user's temporary folder (seen inside packaged Windows apps), so it gets one here.
const temporary = fileURLToPath(new URL('../.local/tmp', import.meta.url));
mkdirSync(temporary, { recursive: true });
for (const name of ['TMP', 'TEMP', 'TMPDIR']) process.env[name] = temporary;
