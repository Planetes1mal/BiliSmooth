import { spawn } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// `import.meta.url` is the real path; argv[1] may reach the script through a symlinked
// folder such as macOS's /var → /private/var, so compare real paths.
export function isMain(moduleUrl) {
  const entry = process.argv[1];
  if (!entry) return false;
  let resolved = path.resolve(entry);
  try { resolved = realpathSync(resolved); } catch {}
  return resolved === fileURLToPath(moduleUrl);
}

export function dispatch({ table, folder, kind, usage }) {
  const [name, ...rest] = process.argv.slice(2), entry = table[name];
  if (!name || name === '--help') { console.log(usage()); process.exitCode = name ? 0 : 1; return; }
  if (!entry) { console.error(`Unknown ${kind} "${name}".\n\n${usage()}`); process.exitCode = 1; return; }
  spawn(process.execPath, [fileURLToPath(new URL(entry.file, folder)), ...(entry.args || []), ...rest], { stdio: 'inherit' })
    .on('close', code => { process.exitCode = code ?? 1; });
}

export function option(args, name, fallback = null) {
  const prefix = `--${name}=`, found = args.find(value => value.startsWith(prefix));
  return found === undefined ? fallback : found.slice(prefix.length);
}
