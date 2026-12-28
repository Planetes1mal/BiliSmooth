import { existsSync, mkdirSync, readdirSync, readlinkSync, symlinkSync, unlinkSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { chromium } from 'playwright';
import local from './local.cjs';
import { isMain } from './entry.mjs';

function link(target, file) {
  try { if (readlinkSync(file) === target) return; unlinkSync(file); } catch {}
  try { symlinkSync(target, file, 'junction'); } catch (error) { if (error.code !== 'EEXIST') throw error; }
}

export function browserEnvironment() {
  const file = chromium.executablePath();
  if (existsSync(file)) return process.env;
  const [, cache, pinned, inside] = /^(.*)[\\/]chromium-(\d+)[\\/](.*)$/.exec(file) || [];
  const names = cache && existsSync(cache) ? readdirSync(cache) : [];
  const installed = names.map(name => /^chromium-(\d+)$/.exec(name)?.[1]).filter(revision => revision && existsSync(path.join(cache, `chromium-${revision}`, inside)))
    .sort((a, b) => b - a)[0];
  if (!installed) {
    console.error(`Playwright's Chromium is missing, so nothing was run: ${file}`);
    return null;
  }
  const folder = path.join(local.tools, 'browsers'); mkdirSync(folder, { recursive: true });
  for (const name of names) if (!/^chromium/.test(name) && !name.startsWith('.')) link(path.join(cache, name), path.join(folder, name));
  for (const kind of ['chromium', 'chromium_headless_shell']) {
    const target = path.join(cache, `${kind}-${installed}`);
    if (existsSync(target)) link(target, path.join(folder, `${kind}-${pinned}`));
  }
  console.error(`Playwright's Chromium ${pinned} is missing; using the installed ${installed}.`);
  return { ...process.env, PLAYWRIGHT_BROWSERS_PATH: folder };
}

if (isMain(import.meta.url)) {
  const env = browserEnvironment(), [command, ...args] = process.argv.slice(2);
  if (!env) process.exitCode = 1;
  else spawn(command === 'node' ? process.execPath : command, args, { stdio: 'inherit', env }).on('close', code => { process.exitCode = code ?? 1; });
}
