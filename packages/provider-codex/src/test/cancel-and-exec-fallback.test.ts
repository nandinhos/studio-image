import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isStudioError } from '@nando/contracts';
import { detectImageMimeFromFile, sha256File } from '@nando/core';
import { CodexAppServerAdapter, CodexExecAdapter } from '../index.js';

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

describe('@nando/provider-codex: cancel & anti-fallback guards', () => {
  it('aborts active app-server turn with turn/interrupt and throws JOB_CANCELLED', async () => {
    const workspaceDir = createTempDir('nando-p2-cancel-');
    const adapter = new CodexAppServerAdapter({
      clientOptions: {
        codexBin: process.execPath,
        codexArgs: [MOCK_CLI_PATH],
        extraEnv: { MOCK_CODEX_SCENARIO: 'slow-turn-for-interrupt' },
      },
    });

    const ac = new AbortController();
    setTimeout(() => ac.abort(), 120);

    try {
      await assert.rejects(
        () =>
          adapter.generate(
            { jobId: 'job-cancel-1', prompt: 'long running generation', workspaceDir },
            () => {},
            ac.signal,
          ),
        (err: unknown) => isStudioError(err) && err.code === 'JOB_CANCELLED',
      );
    } finally {
      await adapter.close();
    }
  });

  it('blocks commandExecution trying scripts/image_gen.py in app-server adapter', async () => {
    const workspaceDir = createTempDir('nando-p2-guard-');
    const adapter = new CodexAppServerAdapter({
      clientOptions: {
        codexBin: process.execPath,
        codexArgs: [MOCK_CLI_PATH],
        extraEnv: { MOCK_CODEX_SCENARIO: 'forbidden-script-fallback' },
      },
    });

    try {
      await assert.rejects(
        () =>
          adapter.generate(
            { jobId: 'job-guard-1', prompt: 'generate icon', workspaceDir },
            () => {},
            new AbortController().signal,
          ),
        (err: unknown) => isStudioError(err) && err.code === 'AUTH_FORBIDDEN_FALLBACK',
      );
    } finally {
      await adapter.close();
    }
  });
});

describe('@nando/provider-codex: CodexExecAdapter fallback', () => {
  it('checks account status across ChatGPT, API key, and unauthenticated modes', async () => {
    const chatgpt = new CodexExecAdapter({
      codexBin: process.execPath,
      codexPreArgs: [MOCK_CLI_PATH],
      extraEnv: { MOCK_CODEX_SCENARIO: 'happy' },
    });
    const apiKey = new CodexExecAdapter({
      codexBin: process.execPath,
      codexPreArgs: [MOCK_CLI_PATH],
      extraEnv: { MOCK_CODEX_SCENARIO: 'api-key-auth' },
    });
    const unauth = new CodexExecAdapter({
      codexBin: process.execPath,
      codexPreArgs: [MOCK_CLI_PATH],
      extraEnv: { MOCK_CODEX_SCENARIO: 'unauthenticated' },
    });

    const s1 = await chatgpt.getAccountStatus();
    assert.equal(s1.authenticated, true);
    assert.equal(s1.authMode, 'chatgpt_individual');

    const s2 = await apiKey.getAccountStatus();
    assert.equal(s2.authenticated, true);
    assert.equal(s2.authMode, 'byok_api_key');

    const s3 = await unauth.getAccountStatus();
    assert.equal(s3.authenticated, false);
    assert.equal(s3.authMode, 'unauthenticated');
  });

  it('generates and edits images via codex exec JSONL while preserving original SHA-256', async () => {
    const workspaceDir = createTempDir('nando-p2-exec-');
    const inputPath = path.join(workspaceDir, 'originals', 'photo.png');
    fs.mkdirSync(path.dirname(inputPath), { recursive: true });
    fs.writeFileSync(inputPath, Buffer.from(SAMPLE_PNG_BASE64, 'base64'));
    const before = sha256File(inputPath);

    const adapter = new CodexExecAdapter({
      codexBin: process.execPath,
      codexPreArgs: [MOCK_CLI_PATH],
      extraEnv: { MOCK_CODEX_SCENARIO: 'happy' },
    });

    const gen = await adapter.generate(
      { jobId: 'exec-gen-1', prompt: 'minimal icon', workspaceDir },
      () => {},
      new AbortController().signal,
    );
    assert.equal(gen.generationId, 'gen-exec-1');
    assert.equal(detectImageMimeFromFile(gen.tempFilePath), 'image/png');

    const edited = await adapter.edit(
      { jobId: 'exec-edit-1', prompt: 'add warm light', inputImagePath: 'originals/photo.png', workspaceDir },
      () => {},
      new AbortController().signal,
    );
    assert.equal(edited.generationId, 'gen-exec-edit-1');
    assert.equal(detectImageMimeFromFile(edited.tempFilePath), 'image/png');
    assert.equal(sha256File(inputPath).sha256, before.sha256);
  });

  it('blocks scripts/image_gen.py, supports AbortSignal cancellation, and enforces timeout', async () => {
    const workspaceDir = createTempDir('nando-p2-exec-neg-');

    const guardAdapter = new CodexExecAdapter({
      codexBin: process.execPath,
      codexPreArgs: [MOCK_CLI_PATH],
      extraEnv: { MOCK_CODEX_SCENARIO: 'forbidden-script-fallback' },
    });
    await assert.rejects(
      () =>
        guardAdapter.generate(
          { jobId: 'exec-guard', prompt: 'test prompt', workspaceDir },
          () => {},
          new AbortController().signal,
        ),
      (err: unknown) => isStudioError(err) && err.code === 'AUTH_FORBIDDEN_FALLBACK',
    );

    const slowAdapter = new CodexExecAdapter({
      codexBin: process.execPath,
      codexPreArgs: [MOCK_CLI_PATH],
      extraEnv: { MOCK_CODEX_SCENARIO: 'slow-exec' },
      defaultTimeoutMs: 150,
    });

    const ac = new AbortController();
    setTimeout(() => ac.abort(), 80);
    await assert.rejects(
      () =>
        slowAdapter.generate(
          { jobId: 'exec-cancel', prompt: 'test prompt', workspaceDir, timeoutMs: 2_000 },
          () => {},
          ac.signal,
        ),
      (err: unknown) => isStudioError(err) && err.code === 'JOB_CANCELLED',
    );

    await assert.rejects(
      () =>
        slowAdapter.generate(
          { jobId: 'exec-timeout', prompt: 'test prompt', workspaceDir, timeoutMs: 120 },
          () => {},
          new AbortController().signal,
        ),
      (err: unknown) => isStudioError(err) && err.code === 'JOB_TIMEOUT',
    );
  });
});
