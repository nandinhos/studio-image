import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PROVIDER_CODEX_VERSION } from '../index.js';

describe('@nando/provider-codex scaffold', () => {
  it('exports module version', () => {
    assert.equal(PROVIDER_CODEX_VERSION, '0.1.0');
  });
});
