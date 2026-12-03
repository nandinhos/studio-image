import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SERVER_MODULE_VERSION } from '../index.js';

describe('@nando/server scaffold', () => {
  it('exports module version', () => {
    assert.equal(SERVER_MODULE_VERSION, '0.1.0');
  });
});
