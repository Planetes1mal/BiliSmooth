'use strict';
const fs = require('node:fs');

const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'], EXIT_LIMIT_MS = 35000;
const ownSignals = Object.freeze({ handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });

function guardProfile(profile, stop) {
  const options = { recursive: true, force: true, maxRetries: 3 };
  const failed = () => {
    console.error(`带 B 站登录的浏览器配置没能删除，请手动删除：${profile}`);
    process.exitCode = 1; return false;
  };
  const removeAtExit = () => { try { fs.rmSync(profile, options); } catch { failed(); } };
  const interrupt = signal => {
    process.exitCode = 1; stop(signal);
    setTimeout(() => process.exit(), EXIT_LIMIT_MS).unref();
  };
  for (const signal of SIGNALS) process.on(signal, interrupt);
  process.on('exit', removeAtExit);
  return async () => {
    const removed = await fs.promises.rm(profile, options).then(() => true, failed);
    for (const signal of SIGNALS) process.off(signal, interrupt);
    process.off('exit', removeAtExit);
    return removed;
  };
}

module.exports = { ownSignals, guardProfile };
