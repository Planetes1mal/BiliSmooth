import { existsSync } from 'node:fs';
import { chromium } from 'playwright';
import { isMain } from './entry.mjs';

export function requireBrowser() {
  const file = chromium.executablePath();
  if (existsSync(file)) return true;
  console.error(`Playwright's Chromium is missing, so nothing was run: ${file}`);
  process.exitCode = 1; return false;
}

if (isMain(import.meta.url)) requireBrowser();
