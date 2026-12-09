import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

const SERVER_WORKSPACES = [
  '@nando/contracts',
  '@nando/core',
  '@nando/provider-codex',
  '@nando/provider-gemini',
  '@nando/server',
];

function buildBackendWorkspaces() {
  const tscBin = path.join(REPO_ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  for (const ws of SERVER_WORKSPACES) {
    const dirName = ws === '@nando/server' ? 'apps/server' : `packages/${ws.replace('@nando/', '')}`;
    const wsDir = path.join(REPO_ROOT, dirName);
    const res = spawnSync(process.execPath, [tscBin], {
      cwd: wsDir,
      stdio: 'inherit',
      shell: false,
    });
    if (res.status !== 0) {
      process.exit(res.status ?? 1);
    }
  }
}

function main() {
  const serverPort = Number.parseInt(process.env.NANDO_SERVER_PORT ?? '4173', 10);
  const webPort = Number.parseInt(process.env.NANDO_WEB_PORT ?? '5173', 10);
  const resolvedServerPort = Number.isFinite(serverPort) ? serverPort : 4173;
  const resolvedWebPort = Number.isFinite(webPort) ? webPort : 5173;

  process.stdout.write('[dev] Building backend workspaces...\n');
  buildBackendWorkspaces();

  const serverEntry = path.join(REPO_ROOT, 'apps', 'server', 'dist', 'cli.js');
  const viteBin = path.join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const webDir = path.join(REPO_ROOT, 'apps', 'web');

  const serverChild = spawn(
    process.execPath,
    [serverEntry, '--port', String(resolvedServerPort), '--no-open'],
    {
      cwd: REPO_ROOT,
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: false,
    },
  );

  const viteChild = spawn(
    process.execPath,
    [viteBin, '--host', '127.0.0.1', '--port', String(resolvedWebPort)],
    {
      cwd: webDir,
      stdio: 'inherit',
      shell: false,
    },
  );

  let shuttingDown = false;
  const shutdown = (exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (!serverChild.killed) {
      serverChild.kill('SIGTERM');
    }
    if (!viteChild.killed) {
      viteChild.kill('SIGTERM');
    }
    process.exit(exitCode);
  };

  serverChild.stdout.setEncoding('utf8');
  serverChild.stdout.on('data', (chunk) => {
    process.stdout.write(chunk);
    const match = chunk.match(/http:\/\/127\.0\.0\.1:\d+\/#token=([^\s]+)/);
    if (match) {
      process.stdout.write(`\n[dev] Studio Web (Vite HMR): http://127.0.0.1:${resolvedWebPort}/#token=${match[1]}\n\n`);
    }
  });

  serverChild.stderr.setEncoding('utf8');
  serverChild.stderr.on('data', (chunk) => {
    process.stderr.write(chunk);
  });

  serverChild.on('exit', (code) => {
    if (!shuttingDown) {
      process.stderr.write(`[dev] Server exited unexpectedly with code ${code ?? 1}.\n`);
      shutdown(code ?? 1);
    }
  });

  viteChild.on('exit', (code) => {
    if (!shuttingDown) {
      process.stderr.write(`[dev] Vite exited unexpectedly with code ${code ?? 1}.\n`);
      shutdown(code ?? 1);
    }
  });

  process.once('SIGINT', () => shutdown(0));
  process.once('SIGTERM', () => shutdown(0));
}

main();
