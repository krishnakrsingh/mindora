#!/usr/bin/env node
// Scans tracked text files for credential-shaped values without printing them.
import { execFileSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';

const patterns = [
  ['google-api-key', /AIza[0-9A-Za-z_-]{35}/g],
  ['openai-key', /\bsk-(?!ant-)[A-Za-z0-9]{20,}\b/g],
  ['anthropic-key', /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g],
  ['github-token', /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g],
  ['aws-access-key', /\bAKIA[0-9A-Z]{16}\b/g],
  ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g],
  ['slack-token', /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g],
];
const skip = [/(^|\/)node_modules\//, /(^|\/)dist(-server)?\//, /(^|\/)data\//, /\.(png|jpe?g|gif|webp|avif|bmp|ico|pdf|mp[34]|wav|ogg|webm|sqlite|db|zip|lock)$/i];
let files = [];
try {
  // Include untracked, non-ignored files so a secret is caught before the first commit.
  files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
} catch {
  console.error('secret-scan: not a git repository');
  process.exit(2);
}
const findings = [];
for (const file of files) {
  if (skip.some((rule) => rule.test(file))) continue;
  let stat;
  try { stat = statSync(file); } catch { continue; }
  if (!stat.isFile() || stat.size > 5_000_000) continue;
  let text;
  try { text = readFileSync(file, 'utf8'); } catch { continue; }
  for (const [kind, regex] of patterns) {
    regex.lastIndex = 0;
    let match;
    while ((match = regex.exec(text)) !== null) {
      const value = match[0];
      const line = text.slice(0, match.index).split('\n').length;
      findings.push({ file, line, kind, preview: `${value.slice(0, 4)}…(${value.length} chars)` });
      if (value.length === 0) regex.lastIndex++;
    }
  }
}
if (findings.length) {
  for (const finding of findings) console.error(`POTENTIAL SECRET: ${finding.kind} in ${finding.file}:${finding.line} ${finding.preview}`);
  console.error(`secret-scan: ${findings.length} potential secret(s) found. Revoke and remove them before committing.`);
  process.exit(1);
}
console.log(`secret-scan: clean (${files.length} tracked files scanned).`);
