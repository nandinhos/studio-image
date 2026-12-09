import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TAURI_DIR = path.resolve(__dirname, '../src-tauri');

describe('@nando/desktop: Tauri v2 security & bundle config', () => {
  it('enforces withGlobalTauri: false and strict loopback-only CSP', () => {
    const conf = JSON.parse(fs.readFileSync(path.join(TAURI_DIR, 'tauri.conf.json'), 'utf8'));
    assert.equal(conf.app.withGlobalTauri, false);
    assert.equal(conf.build.frontendDist, '../../web/dist');
    assert.ok(conf.app.security.csp.includes("connect-src 'self' http://127.0.0.1:*"));
    assert.equal(conf.app.security.csp.includes('0.0.0.0'), false);
    assert.ok(Array.isArray(conf.bundle.resources));
    assert.ok(conf.bundle.resources.includes('resources/sidecar'));
  });

  it('uses minimal least-privilege capabilities', () => {
    const cap = JSON.parse(
      fs.readFileSync(path.join(TAURI_DIR, 'capabilities', 'default.json'), 'utf8'),
    );
    assert.deepEqual(cap.windows, ['main']);
    assert.deepEqual(cap.permissions, ['core:default', 'dialog:default']);
  });
});
