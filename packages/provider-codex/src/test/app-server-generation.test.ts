import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isStudioError, type ProviderProgressEvent, type RateLimitSummary } from '@nando/contracts';
import { detectImageMimeFromFile, sha256File } from '@nando/core';
import { CodexAppServerAdapter } from '../index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCK_CLI_PATH = path.join(__dirname, 'fixtures', 'mock-codex-cli.js');
const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+8Z8AAAAASUVORK5CYII=';

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

function createAdapter(
  scenario: string,
  mockCodexHome: string,
  onRateLimitsUpdated?: (summary: RateLimitSummary) => void,
): CodexAppServerAdapter {
  return new CodexAppServerAdapter({
    clientOptions: {
      codexBin: process.execPath,
      codexArgs: [MOCK_CLI_PATH],
      extraEnv: {
        MOCK_CODEX_SCENARIO: scenario,
        MOCK_CODEX_HOME: mockCodexHome,
      },
    },
    onRateLimitsUpdated,
    codexHomeFallback: mockCodexHome,
  });
}

describe('@nando/provider-codex: generate() & edit()', () => {
  it('generates image from savedPath inside codexHome and emits progress + rateLimits', async () => {
    const workspaceDir = createTempDir('nando-p2-ws-');
    const codexHome = createTempDir('nando-p2-codex-');

    const progressEvents: ProviderProgressEvent[] = [];
    const rateLimitsUpdates: RateLimitSummary[] = [];
    const adapter = createAdapter('happy', codexHome, (rl) => rateLimitsUpdates.push(rl));

    try {
      const candidate = await adapter.generate(
        {
          jobId: 'job-gen-1',
          prompt: 'minimalist green triangle icon',
          workspaceDir,
        },
        (ev) => progressEvents.push(ev),
        new AbortController().signal,
      );

      assert.equal(candidate.generationId, 'gen-saved-1');
      assert.equal(candidate.revisedPrompt, 'Generated savedPath PNG');
      assert.equal(detectImageMimeFromFile(candidate.tempFilePath), 'image/png');
      assert.ok(candidate.tempFilePath.startsWith(workspaceDir));
      assert.ok(progressEvents.some((e) => e.phase === 'starting'));
      assert.ok(progressEvents.some((e) => e.phase === 'generating'));
      assert.ok(progressEvents.some((e) => e.phase === 'finalizing'));
      assert.ok(rateLimitsUpdates.some((r) => r.primary?.usedPercent === 14));
    } finally {
      await adapter.close();
    }
  });

  it('generates image from inline base64 result', async () => {
    const workspaceDir = createTempDir('nando-p2-ws-inline-');
    const codexHome = createTempDir('nando-p2-codex-inline-');
    const adapter = createAdapter('generate-inline-base64', codexHome);

    try {
      const candidate = await adapter.generate(
        {
          jobId: 'job-inline-1',
          prompt: 'minimalist blue square',
          workspaceDir,
        },
        () => {},
        new AbortController().signal,
      );

      assert.equal(candidate.generationId, 'gen-inline-1');
      assert.equal(detectImageMimeFromFile(candidate.tempFilePath), 'image/png');
    } finally {
      await adapter.close();
    }
  });

  it('edits local image via localImage while preserving original SHA-256 bit-for-bit', async () => {
    const workspaceDir = createTempDir('nando-p2-ws-edit-');
    const codexHome = createTempDir('nando-p2-codex-edit-');
    const inputPath = path.join(workspaceDir, 'originals', 'input.png');
    fs.mkdirSync(path.dirname(inputPath), { recursive: true });
    fs.writeFileSync(inputPath, Buffer.from(SAMPLE_PNG_BASE64, 'base64'));
    const before = sha256File(inputPath);

    const adapter = createAdapter('happy', codexHome);
    try {
      const candidate = await adapter.edit(
        {
          jobId: 'job-edit-1',
          prompt: 'make the background warm sunset',
          inputImagePath: 'originals/input.png',
          workspaceDir,
        },
        () => {},
        new AbortController().signal,
      );

      assert.equal(candidate.generationId, 'gen-edit-1');
      assert.equal(candidate.revisedPrompt, 'Edited with localImage');
      assert.equal(detectImageMimeFromFile(candidate.tempFilePath), 'image/png');
      assert.equal(sha256File(inputPath).sha256, before.sha256);
    } finally {
      await adapter.close();
    }
  });

  it('rejects unauthenticated, API key auth, exhausted rate limit, and escaped savedPath', async () => {
    const workspaceDir = createTempDir('nando-p2-ws-neg-');
    const codexHome = createTempDir('nando-p2-codex-neg-');

    const unauth = createAdapter('unauthenticated', codexHome);
    const apiKey = createAdapter('api-key-auth', codexHome);
    const rateLimited = createAdapter('rate-limited', codexHome);
    const escaped = createAdapter('saved-path-escape', codexHome);

    try {
      await assert.rejects(
        () =>
          unauth.generate(
            { jobId: 'j1', prompt: 'valid prompt', workspaceDir },
            () => {},
            new AbortController().signal,
          ),
        (err: unknown) => isStudioError(err) && err.code === 'AUTH_REQUIRED',
      );

      await assert.rejects(
        () =>
          apiKey.generate(
            { jobId: 'j2', prompt: 'valid prompt', workspaceDir },
            () => {},
            new AbortController().signal,
          ),
        (err: unknown) => isStudioError(err) && err.code === 'AUTH_FORBIDDEN_FALLBACK',
      );

      await assert.rejects(
        () =>
          rateLimited.generate(
            { jobId: 'j3', prompt: 'valid prompt', workspaceDir },
            () => {},
            new AbortController().signal,
          ),
        (err: unknown) => isStudioError(err) && err.code === 'RATE_LIMIT_EXCEEDED',
      );

      await assert.rejects(
        () =>
          escaped.generate(
            { jobId: 'j4', prompt: 'valid prompt', workspaceDir },
            () => {},
            new AbortController().signal,
          ),
        (err: unknown) => isStudioError(err) && err.code === 'SECURITY_PATH_ISOLATION',
      );
    } finally {
      await unauth.close();
      await apiKey.close();
      await rateLimited.close();
      await escaped.close();
    }
  });
});
