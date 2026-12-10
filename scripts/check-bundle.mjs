#!/usr/bin/env node
// Performance budget: the initial (non-lazy) application bundle stays small.
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const assetsDir = path.join(process.cwd(), 'dist', 'assets');
const files = readdirSync(assetsDir);
const entry = files.find((file) => /^index-.*\.js$/.test(file));
const css = files.find((file) => /^index-.*\.css$/.test(file));
if (!entry) {
  console.error('check-bundle: dist/assets/index-*.js not found; run npm run build first.');
  process.exit(2);
}
const jsBytes = statSync(path.join(assetsDir, entry)).size;
const cssBytes = css ? statSync(path.join(assetsDir, css)).size : 0;
const JS_BUDGET = 400 * 1024;
const CSS_BUDGET = 120 * 1024;
console.log(`check-bundle: initial JS ${(jsBytes / 1024).toFixed(1)} KiB, CSS ${(cssBytes / 1024).toFixed(1)} KiB`);
if (jsBytes > JS_BUDGET) {
  console.error(`check-bundle: initial JS exceeds ${JS_BUDGET / 1024} KiB budget. Split or lazy-load new heavy code.`);
  process.exit(1);
}
if (cssBytes > CSS_BUDGET) {
  console.error(`check-bundle: CSS exceeds ${CSS_BUDGET / 1024} KiB budget.`);
  process.exit(1);
}
console.log('check-bundle: within budget.');
