import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import {
  StudioError,
  validateDeterministicParams,
  type DeterministicAdjustmentParams,
  type IDeterministicProcessor,
  type ImageArtifactIntegrity,
  type ImageMimeType,
  type ImageProcessingResult,
} from '@nando/contracts';
import { assertImageMime, detectImageMimeFromFile, resolveConfinedPath, sha256File } from '../security/index.js';

export interface SharpPipelineOptions {
  readonly rootDir?: string;
}

/**
 * Escapa caracteres especiais XML para uso seguro em SVG inline.
 */
export function escapeXml(text: string): string {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function resolveTargetPath(targetPath: string, rootDir?: string): string {
  if (rootDir !== undefined) {
    return resolveConfinedPath(rootDir, targetPath);
  }
  return path.resolve(targetPath);
}

function resolveOutputIdentity(absOut: string): string {
  try {
    const lstat = fs.lstatSync(absOut);
    if (lstat.isSymbolicLink()) {
      if (fs.existsSync(absOut)) {
        return fs.realpathSync(absOut);
      }
      const linkTarget = fs.readlinkSync(absOut);
      return path.resolve(path.dirname(absOut), linkTarget);
    }
    return fs.realpathSync(absOut);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      const parent = path.dirname(absOut);
      if (fs.existsSync(parent)) {
        return path.join(fs.realpathSync(parent), path.basename(absOut));
      }
      return absOut;
    }
    throw err;
  }
}

function assertDistinctOutput(absIn: string, absOut: string): void {
  const realIn = fs.realpathSync(absIn);
  const resolvedOut = resolveOutputIdentity(absOut);
  if (path.resolve(absIn) === path.resolve(absOut) || realIn === resolvedOut) {
    throw new StudioError(
      'SECURITY_ORIGINAL_OVERWRITE',
      'Original preservation violation: outputPath cannot point to inputPath.',
      { inputPath: realIn, outputPath: resolvedOut },
    );
  }
}

function formatToMime(format: string | undefined): ImageMimeType {
  if (format === 'png') return 'image/png';
  if (format === 'jpeg' || format === 'jpg') return 'image/jpeg';
  if (format === 'webp') return 'image/webp';
  throw new StudioError('SECURITY_INVALID_MIME', `Unsupported image format: ${String(format)}`, { format });
}

/**
 * Pipeline determinístico de inspeção e edição local via Sharp.
 */
export class SharpPipeline implements IDeterministicProcessor {
  private readonly rootDir?: string;

  constructor(options: SharpPipelineOptions = {}) {
    if (options.rootDir !== undefined) {
      this.rootDir = fs.realpathSync(path.resolve(options.rootDir));
    }
  }

  async inspectImage(inputPath: string): Promise<ImageArtifactIntegrity> {
    const absIn = resolveTargetPath(inputPath, this.rootDir);

    if (!fs.existsSync(absIn)) {
      throw new StudioError('STORAGE_NOT_FOUND', `Input image not found: ${absIn}`, { inputPath: absIn });
    }

    const detectedMime = detectImageMimeFromFile(absIn);
    if (!detectedMime) {
      throw new StudioError('SECURITY_INVALID_MIME', `Invalid image magic bytes: ${absIn}`, { inputPath: absIn });
    }

    const hash = sha256File(absIn);
    const meta = await sharp(absIn).metadata();

    if (
      meta.width === undefined ||
      meta.height === undefined ||
      meta.channels === undefined ||
      meta.format === undefined
    ) {
      throw new StudioError('SECURITY_INVALID_MIME', `Unable to extract image metadata: ${absIn}`, {
        inputPath: absIn,
      });
    }

    const metaMime = formatToMime(meta.format);
    if (metaMime !== detectedMime) {
      throw new StudioError(
        'SECURITY_INVALID_MIME',
        `Image header mismatch: detected ${detectedMime} vs decoded ${metaMime}`,
        { detectedMime, metaMime },
      );
    }

    return {
      path: absIn,
      mime: detectedMime,
      bytes: hash.bytes,
      sha256: hash.sha256,
      dimensions: {
        width: meta.width,
        height: meta.height,
        channels: meta.channels,
        format: meta.format,
      },
    };
  }

  async applyAdjustments(
    inputPath: string,
    outputPath: string,
    params: DeterministicAdjustmentParams,
  ): Promise<ImageProcessingResult> {
    const validated = validateDeterministicParams(params);
    const absIn = resolveTargetPath(inputPath, this.rootDir);
    const absOut = resolveTargetPath(outputPath, this.rootDir);

    if (!fs.existsSync(absIn)) {
      throw new StudioError('STORAGE_NOT_FOUND', `Input image not found: ${absIn}`, { inputPath: absIn });
    }

    const inputMime = detectImageMimeFromFile(absIn);
    if (!inputMime) {
      throw new StudioError('SECURITY_INVALID_MIME', `Invalid input image magic bytes: ${absIn}`, {
        inputPath: absIn,
      });
    }

    assertDistinctOutput(absIn, absOut);

    const inputBefore = sha256File(absIn);
    const t0 = performance.now();

    let pipeline = sharp(absIn);

    const rotate = validated.rotate ?? 0;
    if (rotate !== 0) {
      pipeline = pipeline.rotate(rotate);
    }

    if (validated.flipHorizontal === true) {
      pipeline = pipeline.flop();
    }

    if (validated.flipVertical === true) {
      pipeline = pipeline.flip();
    }

    if (validated.resize && (validated.resize.width !== undefined || validated.resize.height !== undefined)) {
      pipeline = pipeline.resize({
        width: validated.resize.width,
        height: validated.resize.height,
        fit: validated.resize.fit ?? 'inside',
      });
    }

    const brightness = validated.brightness ?? 1.0;
    const saturation = validated.saturation ?? 1.0;
    if (brightness !== 1.0 || saturation !== 1.0) {
      pipeline = pipeline.modulate({ brightness, saturation });
    }

    const contrast = validated.contrast ?? 1.0;
    if (contrast !== 1.0) {
      const offset = -(128 * contrast) + 128;
      pipeline = pipeline.linear(contrast, offset);
    }

    const overlay = validated.textOverlay;
    if (overlay && overlay.text.length > 0) {
      const intermediate = await pipeline.png().toBuffer({ resolveWithObject: true });
      const w = intermediate.info.width;
      const h = intermediate.info.height;
      const fontSize = overlay.fontSize ?? Math.max(16, Math.round(w * 0.05));
      const x = overlay.x ?? Math.round(w / 2);
      const y = overlay.y ?? Math.round(h - fontSize);
      const color = escapeXml(overlay.color ?? '#ffffff');
      const bgColor = escapeXml(overlay.bgColor ?? 'rgba(0,0,0,0.55)');
      const safeText = escapeXml(overlay.text);

      const svg = `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
        <rect x="0" y="${Math.max(0, y - fontSize - 8)}" width="${w}" height="${fontSize + 20}" fill="${bgColor}" />
        <text x="${x}" y="${y}" font-family="DejaVu Sans, sans-serif" font-size="${fontSize}" font-weight="bold" fill="${color}" text-anchor="middle">${safeText}</text>
      </svg>`;

      pipeline = sharp(intermediate.data).composite([{ input: Buffer.from(svg), top: 0, left: 0 }]);
    }

    const outputFormat = validated.outputFormat ?? 'png';
    if (outputFormat === 'jpeg') {
      pipeline = pipeline.jpeg({ quality: 92 });
    } else if (outputFormat === 'webp') {
      pipeline = pipeline.webp({ quality: 92 });
    } else {
      pipeline = pipeline.png();
    }

    const encoded = await pipeline.toBuffer({ resolveWithObject: true });
    const outputMime = assertImageMime(encoded.data, 'encoded-output');

    const outDir = path.dirname(absOut);
    fs.mkdirSync(outDir, { recursive: true });
    const tmpOut = path.join(outDir, `.tmp-${crypto.randomUUID()}`);

    try {
      fs.writeFileSync(tmpOut, encoded.data);
      fs.renameSync(tmpOut, absOut);
    } catch (err: unknown) {
      if (fs.existsSync(tmpOut)) {
        fs.rmSync(tmpOut, { force: true });
      }
      throw err;
    }

    const inputAfter = sha256File(absIn);
    if (inputBefore.sha256 !== inputAfter.sha256) {
      throw new StudioError(
        'SECURITY_ORIGINAL_OVERWRITE',
        'Original preservation invariant failed: input SHA-256 changed during processing.',
        { before: inputBefore.sha256, after: inputAfter.sha256 },
      );
    }

    const outputHash = sha256File(absOut);
    const durationMs = Math.round((performance.now() - t0) * 100) / 100;

    return {
      durationMs,
      originalPreserved: true,
      inputSha256: inputBefore.sha256,
      output: {
        path: absOut,
        mime: outputMime,
        bytes: outputHash.bytes,
        sha256: outputHash.sha256,
        dimensions: {
          width: encoded.info.width,
          height: encoded.info.height,
          channels: encoded.info.channels,
          format: encoded.info.format,
        },
      },
    };
  }
}
