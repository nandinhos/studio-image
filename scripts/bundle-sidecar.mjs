import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const TARGET_DIR = path.join(REPO_ROOT, 'apps', 'desktop', 'src-tauri', 'resources', 'sidecar');

function ensureExists(filePath, hint) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing required build artifact: ${filePath}. ${hint}`);
  }
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  fs.cpSync(src, dst, { recursive: true, dereference: true });
}

function sha256File(filePath) {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function main() {
  const webIndex = path.join(REPO_ROOT, 'apps', 'web', 'dist', 'index.html');
  const serverCli = path.join(REPO_ROOT, 'apps', 'server', 'dist', 'cli.js');
  ensureExists(webIndex, 'Run "npm run build" first.');
  ensureExists(serverCli, 'Run "npm run build" first.');

  fs.rmSync(TARGET_DIR, { recursive: true, force: true });
  fs.mkdirSync(TARGET_DIR, { recursive: true });
  fs.writeFileSync(path.join(TARGET_DIR, '.gitkeep'), '');

  // 1. Copy Node.js runtime binary for current target platform
  const nodeName = process.platform === 'win32' ? 'node.exe' : 'node';
  const targetNode = path.join(TARGET_DIR, nodeName);
  fs.copyFileSync(process.execPath, targetNode);
  if (process.platform !== 'win32') {
    fs.chmodSync(targetNode, 0o755);
  }

  // 2. Copy root package.json and compiled workspace dists
  fs.copyFileSync(path.join(REPO_ROOT, 'package.json'), path.join(TARGET_DIR, 'package.json'));

  const workspaces = [
    'packages/contracts',
    'packages/core',
    'packages/provider-codex',
    'packages/provider-gemini',
    'apps/server',
  ];

  for (const ws of workspaces) {
    const srcPkg = path.join(REPO_ROOT, ws, 'package.json');
    const srcDist = path.join(REPO_ROOT, ws, 'dist');
    const dstWs = path.join(TARGET_DIR, ws);
    fs.mkdirSync(dstWs, { recursive: true });
    fs.copyFileSync(srcPkg, path.join(dstWs, 'package.json'));
    copyDir(srcDist, path.join(dstWs, 'dist'));
  }

  // 3. Copy node_modules runtime dependencies (including @img/sharp-* native binaries)
  const rootNodeModules = path.join(REPO_ROOT, 'node_modules');
  if (fs.existsSync(rootNodeModules)) {
    copyDir(rootNodeModules, path.join(TARGET_DIR, 'node_modules'));
  }

  const manifest = {
    bundledAt: new Date().toISOString(),
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
    serverCliSha256: sha256File(serverCli),
  };

  fs.writeFileSync(path.join(TARGET_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));
  process.stdout.write(`Sidecar bundled at ${TARGET_DIR} (${process.platform}/${process.arch})\n`);
}

main();
