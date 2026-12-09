import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const TARGET_DIR = path.join(REPO_ROOT, 'apps', 'desktop', 'src-tauri', 'resources', 'sidecar');

const RUNTIME_WORKSPACES = [
  'packages/contracts',
  'packages/core',
  'packages/provider-codex',
  'packages/provider-gemini',
  'apps/server',
];

const FORBIDDEN_PACKAGES = new Set(['vite', 'react', 'react-dom', 'typescript', '@biomejs/biome']);

function isForbiddenPackage(pkgName) {
  if (FORBIDDEN_PACKAGES.has(pkgName)) {
    return true;
  }
  return pkgName.startsWith('@types/') || pkgName.startsWith('@biomejs/');
}

function ensureExists(filePath, hint) {
  if (!fs.existsSync(filePath)) {
    throw new Error(`Missing required build artifact: ${filePath}. ${hint}`);
  }
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  fs.cpSync(src, dst, { recursive: true, dereference: true });
}

function sha256File(filePath) {
  const buf = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function computeDirSizeBytes(dirPath) {
  let total = 0;
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      total += computeDirSizeBytes(fullPath);
    } else if (entry.isFile()) {
      total += fs.statSync(fullPath).size;
    }
  }
  return total;
}

function enqueueNestedDependencies(pkgDir, enqueue) {
  const nestedNm = path.join(pkgDir, 'node_modules');
  if (!fs.existsSync(nestedNm)) {
    return;
  }
  for (const entry of fs.readdirSync(nestedNm, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) {
      continue;
    }
    if (entry.name.startsWith('@')) {
      const scopeDir = path.join(nestedNm, entry.name);
      for (const scoped of fs.readdirSync(scopeDir, { withFileTypes: true })) {
        if (!scoped.isDirectory()) {
          continue;
        }
        const nestedPkgJson = path.join(scopeDir, scoped.name, 'package.json');
        if (fs.existsSync(nestedPkgJson)) {
          const pkg = readJson(nestedPkgJson);
          enqueue(pkg.dependencies);
          enqueue(pkg.optionalDependencies);
        }
      }
    } else {
      const nestedPkgJson = path.join(nestedNm, entry.name, 'package.json');
      if (fs.existsSync(nestedPkgJson)) {
        const pkg = readJson(nestedPkgJson);
        enqueue(pkg.dependencies);
        enqueue(pkg.optionalDependencies);
      }
    }
  }
}

function collectRuntimeDependencies(rootNodeModules, workspacePkgNames) {
  const visited = new Set();
  const resolved = new Set();
  const queue = [];

  const enqueue = (deps) => {
    if (!deps || typeof deps !== 'object') {
      return;
    }
    for (const pkgName of Object.keys(deps)) {
      if (!visited.has(pkgName)) {
        queue.push(pkgName);
      }
    }
  };

  for (const ws of RUNTIME_WORKSPACES) {
    const wsPkg = readJson(path.join(REPO_ROOT, ws, 'package.json'));
    enqueue(wsPkg.dependencies);
    enqueue(wsPkg.optionalDependencies);
  }

  // Ensure sharp and locally installed @img/sharp-* native packages are always included
  queue.push('sharp');
  const imgScopeDir = path.join(rootNodeModules, '@img');
  if (fs.existsSync(imgScopeDir)) {
    for (const entry of fs.readdirSync(imgScopeDir, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.startsWith('sharp-')) {
        queue.push(`@img/${entry.name}`);
      }
    }
  }

  while (queue.length > 0) {
    const pkgName = queue.shift();
    if (!pkgName || visited.has(pkgName)) {
      continue;
    }
    visited.add(pkgName);

    if (workspacePkgNames.has(pkgName) || isForbiddenPackage(pkgName)) {
      continue;
    }

    const pkgDir = path.join(rootNodeModules, ...pkgName.split('/'));
    const pkgJsonPath = path.join(pkgDir, 'package.json');
    if (!fs.existsSync(pkgJsonPath)) {
      continue;
    }

    resolved.add(pkgName);
    const pkgJson = readJson(pkgJsonPath);
    enqueue(pkgJson.dependencies);
    enqueue(pkgJson.optionalDependencies);
    enqueueNestedDependencies(pkgDir, enqueue);
  }

  return Array.from(resolved).sort();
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

  // 2. Copy root package.json and compiled runtime workspaces
  fs.copyFileSync(path.join(REPO_ROOT, 'package.json'), path.join(TARGET_DIR, 'package.json'));

  const targetNodeModules = path.join(TARGET_DIR, 'node_modules');
  fs.mkdirSync(targetNodeModules, { recursive: true });

  const workspacePkgNames = new Set();
  for (const ws of RUNTIME_WORKSPACES) {
    const srcPkgPath = path.join(REPO_ROOT, ws, 'package.json');
    const srcDist = path.join(REPO_ROOT, ws, 'dist');
    const wsPkg = readJson(srcPkgPath);
    workspacePkgNames.add(wsPkg.name);

    const dstWs = path.join(TARGET_DIR, ws);
    fs.mkdirSync(dstWs, { recursive: true });
    fs.copyFileSync(srcPkgPath, path.join(dstWs, 'package.json'));
    copyDir(srcDist, path.join(dstWs, 'dist'));

    // Also materialize workspace package inside node_modules for portable resolution
    const dstWsModule = path.join(targetNodeModules, ...wsPkg.name.split('/'));
    fs.mkdirSync(dstWsModule, { recursive: true });
    fs.copyFileSync(srcPkgPath, path.join(dstWsModule, 'package.json'));
    copyDir(srcDist, path.join(dstWsModule, 'dist'));
  }

  // 3. Copy only production runtime dependencies (excluding dev/build tooling)
  const rootNodeModules = path.join(REPO_ROOT, 'node_modules');
  const runtimePackages = fs.existsSync(rootNodeModules)
    ? collectRuntimeDependencies(rootNodeModules, workspacePkgNames)
    : [];

  for (const pkgName of runtimePackages) {
    const srcPkgDir = path.join(rootNodeModules, ...pkgName.split('/'));
    const dstPkgDir = path.join(targetNodeModules, ...pkgName.split('/'));
    copyDir(srcPkgDir, dstPkgDir);
  }

  const totalBytes = computeDirSizeBytes(TARGET_DIR);
  const manifest = {
    bundledAt: new Date().toISOString(),
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
    serverCliSha256: sha256File(serverCli),
    runtimePackageCount: runtimePackages.length,
    totalBytes,
  };

  fs.writeFileSync(path.join(TARGET_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));
  const totalMb = (totalBytes / (1024 * 1024)).toFixed(2);
  process.stdout.write(
    `Sidecar bundled at ${TARGET_DIR} (${process.platform}/${process.arch}, ${runtimePackages.length} runtime pkgs, ${totalMb} MB)\n`,
  );
}

main();
