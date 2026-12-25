'use strict';
const path = require('node:path');

const ROOT = path.resolve(__dirname, '../..');
const LOCAL = path.join(ROOT, 'local');
const layout = Object.freeze({
  runs: path.join(LOCAL, 'runs'),
  tmp: path.join(LOCAL, 'tmp'),
  tools: path.join(LOCAL, 'tools'),
  store: path.join(LOCAL, 'store')
});

module.exports = layout;
