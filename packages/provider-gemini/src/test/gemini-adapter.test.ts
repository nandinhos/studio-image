import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { isStudioError, type ProviderProgressEvent } from '@nando/contracts';
import { detectImageMimeFromFile, sha256File } from '@nando/core';
import { GeminiImageProviderAdapter } from '../index.js';

const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+8Z8AAAAASUVORK5CYII=';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nando-gemini-')));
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

describe('@nando/provider-gemini: GeminiImageProviderAdapter', () => {
  it('reports unauthenticated when no API key is configured and rejects generate()', async () => {
    const dir = createTempDir();
    const adapter = new GeminiImageProviderAdapter({ getApiKey: () => null });

    const status = await adapter.getAccountStatus();
    assert.equal(status.authenticated, false);
    assert.equal(status.authMode, 'unauthenticated');

    await assert.rejects(
      () =>
        adapter.generate(
          { jobId: 'g-unauth', prompt: 'minimal studio sphere', workspaceDir: dir },
          () => {},
          new AbortController().signal,
        ),
      (err: unknown) => isStudioError(err) && err.code === 'AUTH_REQUIRED',
    );
  });

  it('generates and edits images with mock client while preserving original SHA-256', async () => {
    const dir = createTempDir();
    const inputPath = path.join(dir, 'originals', 'src.png');
    fs.mkdirSync(path.dirname(inputPath), { recursive: true });
    fs.writeFileSync(inputPath, Buffer.from(SAMPLE_PNG_BASE64, 'base64'));
    const before = sha256File(inputPath);

    const progress: ProviderProgressEvent[] = [];
    const adapter = new GeminiImageProviderAdapter({
      getApiKey: () => 'AIzaMockKeyForUnitTestsOnly',
      clientFactory: () => ({
        async generateContent() {
          return {
            candidates: [
              {
                content: {
                  parts: [
                    { text: 'Studio editorial finish applied.' },
                    { inlineData: { data: SAMPLE_PNG_BASE64, mimeType: 'image/png' } },
                  ],
                },
              },
            ],
          };
        },
      }),
    });

    const status = await adapter.getAccountStatus();
    assert.equal(status.authenticated, true);
    assert.equal(status.authMode, 'byok_api_key');

    const models = await adapter.listModels();
    assert.ok(models.length >= 2);

    const gen = await adapter.generate(
      { jobId: 'g-gen-1', prompt: 'minimal ceramic mug', workspaceDir: dir },
      (ev) => progress.push(ev),
      new AbortController().signal,
    );
    assert.equal(detectImageMimeFromFile(gen.tempFilePath), 'image/png');
    assert.equal(gen.revisedPrompt, 'Studio editorial finish applied.');
    assert.ok(progress.some((p) => p.phase === 'finalizing'));

    const edited = await adapter.edit(
      {
        jobId: 'g-edit-1',
        prompt: 'add warm golden hour glow',
        inputImagePath: 'originals/src.png',
        workspaceDir: dir,
      },
      () => {},
      new AbortController().signal,
    );
    assert.equal(detectImageMimeFromFile(edited.tempFilePath), 'image/png');
    assert.equal(sha256File(inputPath).sha256, before.sha256);
  });

  it('rejects invalid MIME payload and supports AbortSignal cancellation', async () => {
    const dir = createTempDir();

    const badMimeAdapter = new GeminiImageProviderAdapter({
      getApiKey: () => 'AIzaMockKeyForUnitTestsOnly',
      clientFactory: () => ({
        async generateContent() {
          return {
            data: Buffer.from('not-an-image', 'utf8').toString('base64'),
          };
        },
      }),
    });

    await assert.rejects(
      () =>
        badMimeAdapter.generate(
          { jobId: 'g-bad-mime', prompt: 'test prompt', workspaceDir: dir },
          () => {},
          new AbortController().signal,
        ),
      (err: unknown) => isStudioError(err) && err.code === 'SECURITY_INVALID_MIME',
    );

    const slowAdapter = new GeminiImageProviderAdapter({
      getApiKey: () => 'AIzaMockKeyForUnitTestsOnly',
      clientFactory: () => ({
        generateContent({ config }) {
          return new Promise((_resolve, reject) => {
            config?.abortSignal?.addEventListener(
              'abort',
              () => reject(new Error('Aborted')),
              { once: true },
            );
          });
        },
      }),
    });

    const ac = new AbortController();
    setTimeout(() => ac.abort(), 50);

    await assert.rejects(
      () =>
        slowAdapter.generate(
          { jobId: 'g-cancel', prompt: 'slow prompt', workspaceDir: dir },
          () => {},
          ac.signal,
        ),
      (err: unknown) => isStudioError(err) && err.code === 'JOB_CANCELLED',
    );
  });

  it('supports isInstalled(), startAuth(), logout() in memory without echoing apiKey and blocks generate() post-logout', async () => {
    const dir = createTempDir();
    const envSecret = 'AIzaEnvFallbackKeyForTestOnly123';
    const runtimeSecret = 'AIzaRuntimeSecretKeyForTestOnly999';

    const adapter = new GeminiImageProviderAdapter({
      getApiKey: () => envSecret,
      clientFactory: () => ({
        async generateContent() {
          return { data: SAMPLE_PNG_BASE64 };
        },
      }),
    });

    assert.equal(await adapter.isInstalled(), true);
    assert.equal((await adapter.getAccountStatus()).authenticated, true);

    // Rejects short/missing key without echoing
    await assert.rejects(
      () => adapter.startAuth({ apiKey: 'short' }),
      (err: unknown) => isStudioError(err) && err.code === 'VALIDATION_ERROR',
    );

    // startAuth stores in memory and never echoes apiKey
    const authResult = await adapter.startAuth({ apiKey: runtimeSecret });
    assert.equal(authResult.providerId, 'google-gemini');
    assert.equal(authResult.installed, true);
    assert.equal(authResult.account.authenticated, true);
    assert.equal(authResult.account.authMode, 'byok_api_key');
    assert.equal(JSON.stringify(authResult).includes(runtimeSecret), false);
    assert.equal(JSON.stringify(authResult).includes(envSecret), false);

    // logout clears memory and disables env fallback for the session
    const logoutResult = await adapter.logout();
    assert.equal(logoutResult.providerId, 'google-gemini');
    assert.equal(logoutResult.installed, true);
    assert.equal(logoutResult.account.authenticated, false);
    assert.equal(logoutResult.account.authMode, 'unauthenticated');

    const statusAfterLogout = await adapter.getAccountStatus();
    assert.equal(statusAfterLogout.authenticated, false);
    assert.equal(statusAfterLogout.authMode, 'unauthenticated');

    // generate() must be blocked after logout even though env getter still returns a key
    await assert.rejects(
      () =>
        adapter.generate(
          { jobId: 'g-post-logout', prompt: 'minimal studio sphere', workspaceDir: dir },
          () => {},
          new AbortController().signal,
        ),
      (err: unknown) => isStudioError(err) && err.code === 'AUTH_REQUIRED',
    );
  });
});
