import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import sharp from 'sharp';
import { isStudioError } from '@nando/contracts';
import { SharpPipeline, escapeXml, sha256File } from '../index.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nando-sharp-')));
  tempDirs.push(dir);
  return dir;
}

async function createSamplePng(filePath: string, width = 120, height = 80): Promise<void> {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  await sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 30, g: 120, b: 220, alpha: 1 },
    },
  })
    .png()
    .toFile(filePath);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('@nando/core imaging: SharpPipeline', () => {
  it('escapes XML special characters safely', () => {
    assert.equal(escapeXml(`<tag attr="1" single='2'>A & B</tag>`), '&lt;tag attr=&quot;1&quot; single=&apos;2&apos;&gt;A &amp; B&lt;/tag&gt;');
  });

  it('inspects valid PNG image and returns integrity metadata', async () => {
    const dir = createTempDir();
    const imgPath = path.join(dir, 'sample.png');
    await createSamplePng(imgPath, 100, 60);

    const pipeline = new SharpPipeline({ rootDir: dir });
    const info = await pipeline.inspectImage('sample.png');

    assert.equal(info.path, imgPath);
    assert.equal(info.mime, 'image/png');
    assert.equal(info.dimensions.width, 100);
    assert.equal(info.dimensions.height, 60);
    assert.equal(info.sha256.length, 64);
    assert.ok(info.bytes > 0);
  });

  it('applies adjustments, flips, resize, XML text overlay, and formats while preserving original SHA-256', async () => {
    const dir = createTempDir();
    const inputPath = path.join(dir, 'originals', 'source.png');
    await createSamplePng(inputPath, 200, 100);
    const before = sha256File(inputPath);

    const pipeline = new SharpPipeline({ rootDir: dir });

    const pngResult = await pipeline.applyAdjustments('originals/source.png', 'derived/out.png', {
      brightness: 1.2,
      contrast: 1.1,
      saturation: 0.9,
      rotate: 90,
      flipHorizontal: true,
      flipVertical: true,
      resize: { width: 80, height: 160, fit: 'inside' },
      textOverlay: { text: `Nando & "Studio" <100%>` },
      outputFormat: 'png',
    });

    assert.equal(pngResult.originalPreserved, true);
    assert.equal(pngResult.inputSha256, before.sha256);
    assert.equal(sha256File(inputPath).sha256, before.sha256);
    assert.equal(pngResult.output.mime, 'image/png');
    assert.ok(fs.existsSync(pngResult.output.path));

    const jpegResult = await pipeline.applyAdjustments('originals/source.png', 'derived/out.jpg', {
      outputFormat: 'jpeg',
    });
    assert.equal(jpegResult.output.mime, 'image/jpeg');

    const webpResult = await pipeline.applyAdjustments('originals/source.png', 'derived/out.webp', {
      outputFormat: 'webp',
    });
    assert.equal(webpResult.output.mime, 'image/webp');
    assert.equal(sha256File(inputPath).sha256, before.sha256);
  });

  it('blocks direct overwrite and symlink overwrite of original file', async () => {
    const dir = createTempDir();
    const inputPath = path.join(dir, 'source.png');
    await createSamplePng(inputPath);
    const before = sha256File(inputPath);

    const pipeline = new SharpPipeline({ rootDir: dir });

    await assert.rejects(
      () => pipeline.applyAdjustments('source.png', 'source.png', { brightness: 1.1 }),
      (err: unknown) => isStudioError(err) && err.code === 'SECURITY_ORIGINAL_OVERWRITE',
    );

    const linkOut = path.join(dir, 'alias.png');
    fs.symlinkSync(inputPath, linkOut);
    await assert.rejects(
      () => pipeline.applyAdjustments('source.png', 'alias.png', { brightness: 1.1 }),
      (err: unknown) => isStudioError(err) && err.code === 'SECURITY_ORIGINAL_OVERWRITE',
    );

    assert.equal(sha256File(inputPath).sha256, before.sha256);
  });

  it('rejects spoofed MIME, invalid params, and path traversal outside rootDir', async () => {
    const dir = createTempDir();
    const fakePng = path.join(dir, 'fake.png');
    fs.writeFileSync(fakePng, 'not actually a png');

    const realPng = path.join(dir, 'real.png');
    await createSamplePng(realPng);

    const pipeline = new SharpPipeline({ rootDir: dir });

    await assert.rejects(
      () => pipeline.inspectImage('fake.png'),
      (err: unknown) => isStudioError(err) && err.code === 'SECURITY_INVALID_MIME',
    );

    await assert.rejects(
      () => pipeline.applyAdjustments('real.png', 'out.png', { brightness: 9.9 }),
      (err: unknown) => isStudioError(err) && err.code === 'VALIDATION_ERROR',
    );

    await assert.rejects(
      () => pipeline.applyAdjustments('real.png', '../escape.png', { brightness: 1.1 }),
      (err: unknown) => isStudioError(err) && err.code === 'SECURITY_PATH_ISOLATION',
    );
  });
});
