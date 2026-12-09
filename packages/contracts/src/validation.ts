import { StudioError } from './errors.js';
import type { DeterministicAdjustmentParams, ImageMimeType } from './imaging.js';

const SUPPORTED_MIMES: readonly ImageMimeType[] = ['image/png', 'image/jpeg', 'image/webp'];

export function isSupportedImageMime(value: string): value is ImageMimeType {
  return (SUPPORTED_MIMES as readonly string[]).includes(value);
}

export function validatePromptText(prompt: string): string {
  const normalized = prompt.trim();
  if (normalized.length < 3) {
    throw new StudioError('VALIDATION_ERROR', 'Prompt must contain at least 3 non-whitespace characters.');
  }
  if (normalized.length > 4000) {
    throw new StudioError('VALIDATION_ERROR', 'Prompt exceeds maximum allowed length (4000 characters).');
  }
  return normalized;
}

function assertFiniteRange(value: number | undefined, name: string, min: number, max: number): void {
  if (value === undefined) return;
  if (!Number.isFinite(value) || value < min || value > max) {
    throw new StudioError('VALIDATION_ERROR', `Parameter "${name}" must be between ${min} and ${max}.`, {
      field: name,
      value,
    });
  }
}

export function validateDeterministicParams(params: DeterministicAdjustmentParams): DeterministicAdjustmentParams {
  assertFiniteRange(params.brightness, 'brightness', 0.1, 3.0);
  assertFiniteRange(params.contrast, 'contrast', 0.1, 3.0);
  assertFiniteRange(params.saturation, 'saturation', 0.0, 3.0);
  assertFiniteRange(params.rotate, 'rotate', -360, 360);

  if (params.resize) {
    if (params.resize.width !== undefined) {
      assertFiniteRange(params.resize.width, 'resize.width', 16, 8192);
    }
    if (params.resize.height !== undefined) {
      assertFiniteRange(params.resize.height, 'resize.height', 16, 8192);
    }
  }

  if (params.textOverlay && params.textOverlay.text.length > 200) {
    throw new StudioError('VALIDATION_ERROR', 'Text overlay cannot exceed 200 characters.');
  }

  return params;
}
