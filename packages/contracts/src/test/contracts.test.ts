import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  StudioError,
  isStudioError,
  isSupportedImageMime,
  validateDeterministicParams,
  validatePromptText,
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
});
