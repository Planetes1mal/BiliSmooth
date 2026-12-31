'use strict';
const { execFileSync } = require('node:child_process');
const { existsSync } = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const LOCAL = path.join(ROOT, 'local');

function mainCheckout(root) {
  try {
    const shared = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return path.basename(shared) === '.git' ? path.dirname(shared) : root;
  } catch { return root; }
}
function sharedFolder(name, root = ROOT) {
  const own = path.join(root, 'local', name);
  return existsSync(own) ? own : path.join(mainCheckout(root), 'local', name);
}
const layout = Object.freeze({
  runs: path.join(LOCAL, 'runs'),
  tmp: path.join(LOCAL, 'tmp'),
  tools: sharedFolder('tools'),
  store: sharedFolder('store'),
  sharedFolder
});

module.exports = layout;
