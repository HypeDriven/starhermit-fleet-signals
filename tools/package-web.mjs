// Writes the web loader (index.html) and the file index (starhermit-files.json)
// into the game's folder with `starhermit package --web .` — the folder is what
// the platform serves. The engine leaves development files out of the package
// (its default rules plus .starhermitignore). Run after every change, then
// commit both files. STARHERMIT names the runtime (default: the published
// Linux runtime matching starhermit.txt under ~/sh/runtime).
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const version = /^engine\.version=(.+)$/m.exec(readFileSync(join(root, 'starhermit.txt'), 'utf8'))?.[1];
const fallback = join(homedir(), `sh/runtime/${version}/starhermit-${version}-linux-x86_64/starhermit`);
const exe = process.env.STARHERMIT || (existsSync(fallback) ? fallback : null);
if (!exe) { console.error('set STARHERMIT to the engine runtime'); process.exit(1); }
const manifest = process.env.STARHERMIT_WEB_MANIFEST || join(homedir(), `sh/engine-store/engine/${version}/manifest.json`);
const args = ['package', '--web', '.', ...(existsSync(manifest) ? ['--manifest', manifest] : [])];
execFileSync(exe, args, { cwd: root, stdio: 'inherit' });
