import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  StudioError,
  isStudioError,
  isSupportedImageMime,
  validateDeterministicParams,
  validatePromptText,
  type IImageProviderAdapter,
  type ProviderAuthActionResult,
  type ProviderAuthStartInput,
  type StudioSseEvent,
} from '../index.js';

describe('@nando/contracts validation', () => {
  it('accepts valid supported image MIME types and rejects others', () => {
    assert.equal(isSupportedImageMime('image/png'), true);
    assert.equal(isSupportedImageMime('image/jpeg'), true);
    assert.equal(isSupportedImageMime('image/webp'), true);
    assert.equal(isSupportedImageMime('image/svg+xml'), false);
    assert.equal(isSupportedImageMime('application/octet-stream'), false);
  });

  it('normalizes valid prompt and rejects empty or oversized prompts', () => {
    assert.equal(validatePromptText('  minimal blue cube  '), 'minimal blue cube');
    assert.throws(() => validatePromptText('  '), (err: unknown) => {
      assert.equal(isStudioError(err), true);
      assert.equal((err as StudioError).code, 'VALIDATION_ERROR');
      return true;
    });
    assert.throws(() => validatePromptText('a'.repeat(4001)), (err: unknown) => {
      assert.equal(isStudioError(err), true);
      assert.equal((err as StudioError).code, 'VALIDATION_ERROR');
      return true;
    });
  });

  it('validates deterministic adjustment parameter bounds', () => {
    const ok = validateDeterministicParams({
      brightness: 1.2,
      contrast: 1.1,
      saturation: 0.8,
      rotate: 90,
      resize: { width: 512, height: 512, fit: 'cover' },
      textOverlay: { text: 'Nando Studio' },
    });
    assert.equal(ok.brightness, 1.2);

    assert.throws(
      () => validateDeterministicParams({ brightness: 5.0 }),
      (err: unknown) => isStudioError(err) && err.code === 'VALIDATION_ERROR',
    );
    assert.throws(
      () => validateDeterministicParams({ resize: { width: 4 } }),
      (err: unknown) => isStudioError(err) && err.code === 'VALIDATION_ERROR',
    );
    assert.throws(
      () => validateDeterministicParams({ textOverlay: { text: 'x'.repeat(201) } }),
      (err: unknown) => isStudioError(err) && err.code === 'VALIDATION_ERROR',
    );
  });

  it('supports provider auth contracts and provider.auth.updated SSE event', async () => {
    const startInput: ProviderAuthStartInput = { apiKey: 'test-key' };
    const authResult: ProviderAuthActionResult = {
      providerId: 'openai-codex',
      installed: true,
      account: {
        authenticated: true,
        authMode: 'byok_api_key',
        planType: null,
        rateLimits: null,
      },
      authUrl: null,
      message: 'Authenticated',
    };

    const event: StudioSseEvent = {
      type: 'provider.auth.updated',
      providerId: authResult.providerId,
      installed: authResult.installed,
      account: authResult.account,
      timestamp: '2026-12-09T05:25:00.000Z',
    };

    const adapterWithAuth: Pick<IImageProviderAdapter, 'providerId' | 'isInstalled' | 'startAuth' | 'logout'> = {
      providerId: 'openai-codex',
      isInstalled: async () => true,
      startAuth: async (input?: ProviderAuthStartInput) => ({
        ...authResult,
        message: input?.apiKey ? 'API key saved' : 'OAuth started',
      }),
      logout: async () => ({
        ...authResult,
        account: {
          authenticated: false,
          authMode: 'unauthenticated',
          planType: null,
          rateLimits: null,
        },
        message: 'Logged out',
      }),
    };

    assert.equal(event.type, 'provider.auth.updated');
    assert.equal(event.providerId, 'openai-codex');
    assert.equal(event.installed, true);
    assert.equal(event.account.authenticated, true);
    assert.equal(await adapterWithAuth.isInstalled?.(), true);
    assert.equal((await adapterWithAuth.startAuth?.(startInput))?.message, 'API key saved');
    assert.equal((await adapterWithAuth.logout?.())?.account.authenticated, false);
  });
});
