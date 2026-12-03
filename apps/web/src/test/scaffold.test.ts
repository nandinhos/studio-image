import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { WEB_MODULE_VERSION } from '../index.js';

describe('@nando/web scaffold', () => {
  it('exports module version', () => {
    assert.equal(WEB_MODULE_VERSION, '0.1.0');
  });
});
