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

function installedChrome() {
  if (process.env.BILISMOOTH_CHROME !== undefined) return process.env.BILISMOOTH_CHROME;
  const file = { darwin: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', linux: '/usr/bin/google-chrome',
    win32: path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google/Chrome/Application/chrome.exe') }[process.platform];
  return file && existsSync(file) ? file : '';
}

export function browserEnvironment() {
  const file = chromium.executablePath();
  if (existsSync(file)) return process.env;
  const [, cache, pinned, inside] = /^(.*)[\\/]chromium-(\d+)[\\/](.*)$/.exec(file) || [];
  const names = cache && existsSync(cache) ? readdirSync(cache) : [];
  const installed = names.map(name => /^chromium-(\d+)$/.exec(name)?.[1]).filter(revision => revision && existsSync(path.join(cache, `chromium-${revision}`, inside)))
    .sort((a, b) => b - a)[0];
  if (!installed) {
    const chrome = installedChrome();
    if (!chrome) { console.error('No browser for the checks, so nothing was run. Do not download one: use ego lite, or report the check as not run.'); return null; }
    console.error('Playwright\'s Chromium is missing; using the installed Google Chrome with a fresh profile.');
    return { ...process.env, BILISMOOTH_CHROME: chrome, NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require ${JSON.stringify(path.join(import.meta.dirname, 'installed-chrome.cjs'))}`.trim() };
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
