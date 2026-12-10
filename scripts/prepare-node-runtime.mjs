#!/usr/bin/env node
// Downloads the pinned official Node.js runtime for the Tauri sidecar,
// verifies it against the official SHASUMS256.txt, and installs the single
// node executable into src-tauri/binaries/ under the correct target-triple
// name expected by bundle.externalBin. Reproducible: the version is pinned,
// the archive is checksum-verified, and an already-prepared binary for the
// requested target is reused without re-downloading.
//
// Usage:
//   node scripts/prepare-node-runtime.mjs [--force]
//   MINDORA_NODE_TARGET=x86_64-pc-windows-msvc node scripts/prepare-node-runtime.mjs
//   MINDORA_NODE_VERSION=24.24.0 (default; bump deliberately after checking
//   nodejs.org for newer 24.x LTS security releases)

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, copyFileSync, chmodSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NODE_VERSION = process.env.MINDORA_NODE_VERSION || '24.24.0';
const FORCE = process.argv.includes('--force');

// triple -> { dist: <nodejs.org dist dir>, archive suffix, binary relative path in archive }
const TARGETS = {
  'x86_64-pc-windows-msvc': { dist: 'win-x64', archive: '.zip', binary: `node-v${NODE_VERSION}-win-x64/node.exe`, outExe: '.exe' },
  'aarch64-pc-windows-msvc': { dist: 'win-arm64', archive: '.zip', binary: `node-v${NODE_VERSION}-win-arm64/node.exe`, outExe: '.exe' },
  'x86_64-unknown-linux-gnu': { dist: 'linux-x64', archive: '.tar.xz', binary: `node-v${NODE_VERSION}-linux-x64/bin/node`, outExe: '' },
  'aarch64-unknown-linux-gnu': { dist: 'linux-arm64', archive: '.tar.xz', binary: `node-v${NODE_VERSION}-linux-arm64/bin/node`, outExe: '' },
  'x86_64-apple-darwin': { dist: 'darwin-x64', archive: '.tar.gz', binary: `node-v${NODE_VERSION}-darwin-x64/bin/node`, outExe: '' },
  'aarch64-apple-darwin': { dist: 'darwin-arm64', archive: '.tar.gz', binary: `node-v${NODE_VERSION}-darwin-arm64/bin/node`, outExe: '' },
};

function hostTriple() {
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  if (process.platform === 'win32') return `${arch}-pc-windows-msvc`;
  if (process.platform === 'darwin') return `${arch}-apple-darwin`;
  return `${arch}-unknown-linux-gnu`;
}

const triple = process.env.MINDORA_NODE_TARGET || hostTriple();
const spec = TARGETS[triple];
if (!spec) {
  console.error(`Unsupported target triple: ${triple}. Supported: ${Object.keys(TARGETS).join(', ')}`);
  process.exit(1);
}

const outName = `mindora-node-${triple}${spec.outExe}`;
const binariesDir = path.join(repoRoot, 'src-tauri', 'binaries');
const outPath = path.join(binariesDir, outName);
mkdirSync(binariesDir, { recursive: true });

if (existsSync(outPath) && !FORCE) {
  console.log(`[prepare-node] already prepared: src-tauri/binaries/${outName} (use --force to redo)`);
  process.exit(0);
}

const archiveName = `node-v${NODE_VERSION}-${spec.dist}${spec.archive}`;
const baseUrl = `https://nodejs.org/dist/v${NODE_VERSION}`;
const cacheDir = path.join(repoRoot, '.cache', 'node-runtime', `v${NODE_VERSION}`);
mkdirSync(cacheDir, { recursive: true });
const archivePath = path.join(cacheDir, archiveName);
const sumsPath = path.join(cacheDir, 'SHASUMS256.txt');

async function download(url, dest) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Download failed ${response.status} for ${url}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  writeFileSync(dest, buffer);
  return buffer;
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

if (!existsSync(sumsPath) || FORCE) await download(`${baseUrl}/SHASUMS256.txt`, sumsPath);
const expectedLine = readFileSync(sumsPath, 'utf8').split(/\r?\n/).find((line) => line.trim().endsWith(archiveName));
if (!expectedLine) throw new Error(`No checksum entry for ${archiveName} in SHASUMS256.txt`);
const expected = expectedLine.split(/\s+/)[0].toLowerCase();

if (!existsSync(archivePath) || FORCE) {
  console.log(`[prepare-node] downloading ${archiveName} (Node v${NODE_VERSION})...`);
  await download(`${baseUrl}/${archiveName}`, archivePath);
}
const actual = sha256(archivePath);
if (actual !== expected) {
  throw new Error(`Checksum mismatch for ${archiveName}: expected ${expected}, got ${actual}. Refusing to use it.`);
}
console.log(`[prepare-node] checksum OK (${actual.slice(0, 16)}...)`);

const extractDir = path.join(cacheDir, `extract-${triple}`);
rmSync(extractDir, { recursive: true, force: true });
mkdirSync(extractDir, { recursive: true });

let extractResult;
// tar (bsdtar on Windows, GNU/BSD tar elsewhere) extracts both .zip and
// .tar.* archives; Expand-Archive proved unreliable when spawned.
extractResult = spawnSync('tar', ['-xf', archivePath, '-C', extractDir], { stdio: 'inherit' });
if (extractResult.status !== 0) throw new Error(`Extraction failed for ${archiveName}`);

const sourceBinary = path.join(extractDir, spec.binary);
if (!existsSync(sourceBinary)) throw new Error(`Node binary not found in archive at ${spec.binary}`);
copyFileSync(sourceBinary, outPath);
if (!spec.outExe) chmodSync(outPath, 0o755);
rmSync(extractDir, { recursive: true, force: true });

// Sanity check when the target matches the host architecture/platform.
if (triple === hostTriple()) {
  const version = spawnSync(outPath, ['--version'], { encoding: 'utf8' });
  const versionText = (version.stdout || '').trim();
  if (version.status !== 0 || !versionText.includes(`v${NODE_VERSION}`)) {
    throw new Error(`Prepared runtime failed sanity check: ${versionText} (status ${version.status})`);
  }
  const sqliteProbe = spawnSync(outPath, ['-e', "const {DatabaseSync}=require('node:sqlite'); const db=new DatabaseSync(':memory:'); db.exec('CREATE TABLE t(x)'); console.log('sqlite-ok')"], { encoding: 'utf8' });
  // node:sqlite is loaded via ESM import in the app; the CJS probe validates the builtin exists in this runtime build.
  if (sqliteProbe.status !== 0) throw new Error(`node:sqlite probe failed: ${sqliteProbe.stderr || sqliteProbe.stdout}`);
  console.log(`[prepare-node] sanity OK: ${versionText}, node:sqlite available`);
} else {
  console.log(`[prepare-node] cross target ${triple}: skipping host sanity run`);
}
writeFileSync(path.join(binariesDir, '.gitignore'), '*\n!.gitignore\n', 'utf8');
console.log(`[prepare-node] installed src-tauri/binaries/${outName}`);
