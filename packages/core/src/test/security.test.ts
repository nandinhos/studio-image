import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { isStudioError } from '@nando/contracts';
import {
  assertImageMime,
  buildSanitizedEnv,
  detectImageMime,
  detectImageMimeFromFile,
  resolveConfinedPath,
  sha256File,
} from '../index.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nando-sec-')));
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

describe('@nando/core security: buildSanitizedEnv', () => {
  it('keeps whitelisted keys and strips forbidden API keys from sourceEnv and extra', () => {
    const sanitized = buildSanitizedEnv(
      {
        CUSTOM_SAFE: 'ok',
        OPENAI_API_KEY: 'sk-leak-extra',
        CODEX_API_KEY: 'ck-leak-extra',
      },
      {
        HOME: '/home/tester',
        PATH: '/usr/bin',
        CODEX_HOME: '/home/tester/.codex',
        OPENAI_API_KEY: 'sk-leak-env',
        CODEX_API_KEY: 'ck-leak-env',
        OPENAI_BASE_URL: 'https://evil.example',
        OPENAI_ORG_ID: 'org-123',
        UNRELATED_SECRET: 'should-not-leak',
      },
    );

    assert.equal(sanitized.HOME, '/home/tester');
    assert.equal(sanitized.PATH, '/usr/bin');
    assert.equal(sanitized.CODEX_HOME, '/home/tester/.codex');
    assert.equal(sanitized.CUSTOM_SAFE, 'ok');
    assert.equal(sanitized.OPENAI_API_KEY, undefined);
    assert.equal(sanitized.CODEX_API_KEY, undefined);
    assert.equal(sanitized.OPENAI_BASE_URL, undefined);
    assert.equal(sanitized.OPENAI_ORG_ID, undefined);
    assert.equal(sanitized.UNRELATED_SECRET, undefined);
  });
});

describe('@nando/core security: resolveConfinedPath', () => {
  it('resolves valid relative, nested, and non-existent paths inside rootDir', () => {
    const root = createTempDir();
    const nestedDir = path.join(root, 'projects', 'p1');
    fs.mkdirSync(nestedDir, { recursive: true });
    const existingFile = path.join(nestedDir, 'image.png');
    fs.writeFileSync(existingFile, Buffer.from([1, 2, 3]));

    assert.equal(resolveConfinedPath(root, 'projects/p1/image.png'), existingFile);
    assert.equal(resolveConfinedPath(root, 'projects/p1/new/sub/out.png'), path.join(nestedDir, 'new', 'sub', 'out.png'));
    assert.equal(resolveConfinedPath(root, '.'), root);
  });

  it('blocks path traversal, absolute escape, null bytes, and external symlinks', () => {
    const root = createTempDir();
    const outside = createTempDir();
    const outsideFile = path.join(outside, 'secret.txt');
    fs.writeFileSync(outsideFile, 'secret');

    assert.throws(
      () => resolveConfinedPath(root, '../escape.png'),
      (err: unknown) => isStudioError(err) && err.code === 'SECURITY_PATH_ISOLATION',
    );
    assert.throws(
      () => resolveConfinedPath(root, outsideFile),
      (err: unknown) => isStudioError(err) && err.code === 'SECURITY_PATH_ISOLATION',
    );
    assert.throws(
      () => resolveConfinedPath(root, 'valid\0.png'),
      (err: unknown) => isStudioError(err) && err.code === 'SECURITY_PATH_ISOLATION',
    );

    const symlinkFile = path.join(root, 'link-out.png');
    fs.symlinkSync(outsideFile, symlinkFile);
    assert.throws(
      () => resolveConfinedPath(root, 'link-out.png'),
      (err: unknown) => isStudioError(err) && err.code === 'SECURITY_PATH_ISOLATION',
    );

    const symlinkDir = path.join(root, 'dir-out');
    fs.symlinkSync(outside, symlinkDir);
    assert.throws(
      () => resolveConfinedPath(root, 'dir-out/nonexistent.png'),
      (err: unknown) => isStudioError(err) && err.code === 'SECURITY_PATH_ISOLATION',
    );

    const danglingLink = path.join(root, 'dangling-out.png');
    fs.symlinkSync(path.join(outside, 'does-not-exist.png'), danglingLink);
    assert.throws(
      () => resolveConfinedPath(root, 'dangling-out.png'),
      (err: unknown) => isStudioError(err) && err.code === 'SECURITY_PATH_ISOLATION',
    );
  });
});

describe('@nando/core security: MIME detection & sha256File', () => {
  it('detects PNG, JPEG, and WEBP magic bytes and rejects spoofed/invalid files', () => {
    const dir = createTempDir();

    const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
    const jpgHeader = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const webpHeader = Buffer.concat([
      Buffer.from('RIFF', 'ascii'),
      Buffer.from([0x24, 0x00, 0x00, 0x00]),
      Buffer.from('WEBP', 'ascii'),
      Buffer.from('VP8 ', 'ascii'),
    ]);

    assert.equal(detectImageMime(pngHeader), 'image/png');
    assert.equal(detectImageMime(jpgHeader), 'image/jpeg');
    assert.equal(detectImageMime(webpHeader), 'image/webp');
    assert.equal(assertImageMime(pngHeader, 'test.png'), 'image/png');

    assert.equal(detectImageMime(Buffer.from('<svg></svg>', 'utf8')), null);
    assert.equal(detectImageMime(Buffer.alloc(0)), null);
    assert.equal(detectImageMime(Buffer.from([0x89, 0x50, 0x4e])), null);

    assert.throws(
      () => assertImageMime(Buffer.from('not an image', 'utf8'), 'fake.png'),
      (err: unknown) => isStudioError(err) && err.code === 'SECURITY_INVALID_MIME',
    );

    const spoofedPath = path.join(dir, 'spoofed.png');
    fs.writeFileSync(spoofedPath, 'plain text pretending to be png');
    assert.equal(detectImageMimeFromFile(spoofedPath), null);

    const realPngPath = path.join(dir, 'real.png');
    fs.writeFileSync(realPngPath, pngHeader);
    assert.equal(detectImageMimeFromFile(realPngPath), 'image/png');

    assert.throws(
      () => detectImageMimeFromFile(path.join(dir, 'missing.png')),
      (err: unknown) => isStudioError(err) && err.code === 'STORAGE_NOT_FOUND',
    );
  });

  it('computes deterministic SHA-256 and throws STORAGE_NOT_FOUND when missing', () => {
    const dir = createTempDir();
    const target = path.join(dir, 'sample.bin');
    const payload = Buffer.from('nando-image-studio-hash-check', 'utf8');
    fs.writeFileSync(target, payload);

    const expectedHash = crypto.createHash('sha256').update(payload).digest('hex');
    const result = sha256File(target);
    assert.equal(result.sha256, expectedHash);
    assert.equal(result.bytes, payload.length);

    assert.throws(
      () => sha256File(path.join(dir, 'absent.bin')),
      (err: unknown) => isStudioError(err) && err.code === 'STORAGE_NOT_FOUND',
    );
  });
});
