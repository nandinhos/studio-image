import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const BUNDLE_SCRIPT = path.join(REPO_ROOT, 'scripts', 'bundle-sidecar.mjs');
const SIDECAR_DIR = path.join(REPO_ROOT, 'apps', 'desktop', 'src-tauri', 'resources', 'sidecar');
const SIDECAR_NODE_MODULES = path.join(SIDECAR_DIR, 'node_modules');
const NODE_BIN_NAME = process.platform === 'win32' ? 'node.exe' : 'node';

const FORBIDDEN_MODULES = ['typescript', 'vite', '@biomejs/biome', 'react'];

function cleanSidecarDir() {
  fs.rmSync(SIDECAR_DIR, { recursive: true, force: true });
  fs.mkdirSync(SIDECAR_DIR, { recursive: true });
  fs.writeFileSync(path.join(SIDECAR_DIR, '.gitkeep'), '');
}

function waitForSidecarReady(child, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    let stderrOutput = '';
    const rl = readline.createInterface({ input: child.stdout });

    const cleanup = () => {
      clearTimeout(timer);
      rl.close();
      child.off('exit', onExit);
      child.off('error', onError);
    };

    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for sidecar.ready (${timeoutMs}ms). stderr: ${stderrOutput}`));
    }, timeoutMs);

    const onExit = (code, signal) => {
      cleanup();
      reject(new Error(`Sidecar exited before ready (code=${code}, signal=${signal}). stderr: ${stderrOutput}`));
    };

    const onError = (err) => {
      cleanup();
      reject(err);
    };

    child.stderr.on('data', (chunk) => {
      stderrOutput += chunk.toString('utf8');
    });

    child.once('exit', onExit);
    child.once('error', onError);

    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) {
        return;
      }
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed.event === 'sidecar.ready') {
          cleanup();
          resolve(parsed);
        }
      } catch {
        // Ignore non-JSON log lines
      }
    });
  });
}

function terminateChild(child, timeoutMs = 5000) {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const forceTimer = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
      }
    }, timeoutMs);

    child.once('exit', () => {
      clearTimeout(forceTimer);
      resolve();
    });

    child.kill('SIGTERM');
  });
}

async function main() {
  const tmpWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), 'nando-sidecar-smoke-'));
  let child = null;

  try {
    // 1. Run bundler script with shell: false
    const bundleResult = spawnSync(process.execPath, [BUNDLE_SCRIPT], {
      cwd: REPO_ROOT,
      shell: false,
      stdio: 'inherit',
    });
    assert.equal(bundleResult.status, 0, `bundle-sidecar.mjs failed with exit code ${bundleResult.status}`);

    // 2. Verify manifest.json and forbidden dev packages are absent
    const manifestPath = path.join(SIDECAR_DIR, 'manifest.json');
    assert.equal(fs.existsSync(manifestPath), true, 'manifest.json must exist in sidecar bundle');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    assert.equal(typeof manifest.serverCliSha256, 'string', 'manifest.serverCliSha256 must be a string');
    assert.ok(manifest.runtimePackageCount > 0, 'manifest.runtimePackageCount must be > 0');
    assert.ok(manifest.totalBytes > 0, 'manifest.totalBytes must be > 0');

    for (const mod of FORBIDDEN_MODULES) {
      const modPath = path.join(SIDECAR_NODE_MODULES, ...mod.split('/'));
      assert.equal(fs.existsSync(modPath), false, `Forbidden dev module found in sidecar bundle: ${mod}`);
    }

    // 3. Spawn bundled node binary pointing to bundled server cli.js
    const bundledNode = path.join(SIDECAR_DIR, NODE_BIN_NAME);
    const bundledCli = path.join(SIDECAR_DIR, 'apps', 'server', 'dist', 'cli.js');
    assert.equal(fs.existsSync(bundledNode), true, 'Bundled node binary must exist');
    assert.equal(fs.existsSync(bundledCli), true, 'Bundled server cli.js must exist');

    child = spawn(bundledNode, [bundledCli, '--sidecar', '--port', '0', '--workspace', tmpWorkspace], {
      cwd: tmpWorkspace,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const ready = await waitForSidecarReady(child);
    assert.equal(ready.event, 'sidecar.ready');
    assert.equal(typeof ready.baseUrl, 'string');
    assert.equal(typeof ready.token, 'string');
    assert.ok(ready.token.length > 0, 'sidecar.ready token must be non-empty');

    // 4. Call GET /health with Bearer token and assert 200 OK
    const healthRes = await fetch(`${ready.baseUrl}/health`, {
      headers: {
        Authorization: `Bearer ${ready.token}`,
      },
    });
    assert.equal(healthRes.status, 200, `Expected GET /health to return 200, got ${healthRes.status}`);

    // 5. Shut down child cleanly without leaving a zombie process
    await terminateChild(child);
    child = null;

    process.stdout.write(
      `Sidecar bundle smoke test passed (runtimePackages=${manifest.runtimePackageCount}, totalMB=${(manifest.totalBytes / (1024 * 1024)).toFixed(2)})\n`,
    );
  } finally {
    if (child) {
      await terminateChild(child);
    }
    cleanSidecarDir();
    fs.rmSync(tmpWorkspace, { recursive: true, force: true });
  }
}

await main();
