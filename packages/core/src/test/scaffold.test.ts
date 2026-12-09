import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CORE_MODULE_VERSION } from '../index.js';

describe('@nando/core scaffold', () => {
  it('exports module version', () => {
    assert.equal(CORE_MODULE_VERSION, '0.1.0');
  });
});
