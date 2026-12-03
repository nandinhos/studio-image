import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const ALLOWED_ENV_KEYS = ['HOME', 'PATH', 'LANG', 'LC_ALL', 'TERM', 'CODEX_HOME', 'USER', 'TMPDIR'];

export function buildSanitizedEnv(extra = {}) {
  const env = {};
  for (const key of ALLOWED_ENV_KEYS) {
    if (process.env[key]) {
      env[key] = process.env[key];
    }
  }
  // Explicitly guarantee no API keys leak into child process
  delete env.OPENAI_API_KEY;
  delete env.CODEX_API_KEY;
  delete env.OPENAI_BASE_URL;
  return { ...env, ...extra };
}

export function resolveConfinedPath(rootDir, targetPath) {
  const realRoot = fs.realpathSync(path.resolve(rootDir));
  const candidate = path.resolve(realRoot, targetPath);

  if (candidate !== realRoot && !candidate.startsWith(realRoot + path.sep)) {
    throw new Error(`Directory isolation violation: ${targetPath} escapes ${realRoot}`);
  }

  // If target or parent exists, verify realpath doesn't escape via symlink
  const checkTarget = fs.existsSync(candidate) ? candidate : path.dirname(candidate);
  if (fs.existsSync(checkTarget)) {
    const realTarget = fs.realpathSync(checkTarget);
    if (realTarget !== realRoot && !realTarget.startsWith(realRoot + path.sep)) {
      throw new Error(`Symlink isolation violation: ${realTarget} escapes ${realRoot}`);
    }
  }

  return candidate;
}

export function detectImageMime(buffer) {
  if (buffer.length >= 8 &&
    buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47 &&
    buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a) {
    return 'image/png';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

export function validateArtifact(rootDir, relativePath) {
  const safePath = resolveConfinedPath(rootDir, relativePath);
  const data = fs.readFileSync(safePath);
  const mime = detectImageMime(data);
  if (!mime) {
    throw new Error(`Invalid artifact MIME signature for ${relativePath}`);
  }
  const sha256 = crypto.createHash('sha256').update(data).digest('hex');
  return {
    path: safePath,
    mime,
    bytes: data.length,
    sha256,
  };
}

/**
 * Executa Codex CLI em modo JSONL com timeout, cancelamento e captura de eventos.
 */
export async function runCodexExec({
  workspaceDir,
  prompt,
  inputImages = [],
  timeoutMs = 120_000,
  signal,
  onEvent,
  codexBin = 'codex',
}) {
  const realWorkspace = fs.realpathSync(path.resolve(workspaceDir));
  const safeImages = inputImages.map((img) => resolveConfinedPath(realWorkspace, img));

  const args = [
    'exec',
    '--skip-git-repo-check',
    '--ephemeral',
    '-s', 'workspace-write',
    '-C', realWorkspace,
    '--json',
  ];
  for (const img of safeImages) {
    args.push('-i', img);
  }
  args.push(prompt);

  const ac = new AbortController();
  let timedOut = false;
  let cancelled = false;

  const onExternalAbort = () => {
    cancelled = true;
    ac.abort(new Error('Cancelled by caller'));
  };
  if (signal) {
    if (signal.aborted) onExternalAbort();
    else signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    ac.abort(new Error(`Timeout after ${timeoutMs}ms`));
  }, timeoutMs);

  const t0 = performance.now();
  const child = spawn(codexBin, args, {
    cwd: realWorkspace,
    env: buildSanitizedEnv(),
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let forceKillTimer = null;
  ac.signal.addEventListener('abort', () => {
    if (!child.killed) {
      child.kill('SIGTERM');
      forceKillTimer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch {}
      }, 1000);
    }
  }, { once: true });

  const events = [];
  const stderrChunks = [];
  child.stderr.on('data', (chunk) => stderrChunks.push(chunk));

  const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line);
      events.push(parsed);
      if (onEvent) onEvent(parsed);
    } catch {
      events.push({ type: 'raw.non_json', line });
    }
  }

  const exit = await new Promise((resolve) => {
    child.once('close', (code, sig) => resolve({ code, signal: sig }));
  });

  clearTimeout(timer);
  if (forceKillTimer) clearTimeout(forceKillTimer);
  if (signal) signal.removeEventListener('abort', onExternalAbort);

  return {
    durationMs: Math.round((performance.now() - t0) * 100) / 100,
    exitCode: exit.code,
    exitSignal: exit.signal,
    timedOut,
    cancelled,
    eventCount: events.length,
    events,
    stderr: Buffer.concat(stderrChunks).toString('utf8'),
  };
}
