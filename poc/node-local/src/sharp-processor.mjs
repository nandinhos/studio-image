import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';

function escapeXml(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function sha256File(filePath) {
  const buf = fs.readFileSync(filePath);
  return {
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    bytes: buf.length,
  };
}

/**
 * Executa pipeline determinístico de edição local com Sharp preservando o original.
 */
export async function processImageDeterministic({
  inputPath,
  outputPath,
  brightness = 1.0,
  contrast = 1.0,
  saturation = 1.0,
  resize = null,
  rotate = 0,
  textOverlay = null,
}) {
  const absIn = path.resolve(inputPath);
  const absOut = path.resolve(outputPath);

  if (absIn === absOut) {
    throw new Error('Original preservation violation: outputPath must differ from inputPath');
  }
  if (!fs.existsSync(absIn)) {
    throw new Error(`Input file not found: ${absIn}`);
  }

  const inputBefore = sha256File(absIn);
  const t0 = performance.now();

  let pipeline = sharp(absIn);

  if (rotate !== 0) {
    pipeline = pipeline.rotate(rotate);
  }

  if (resize && (resize.width || resize.height)) {
    pipeline = pipeline.resize({
      width: resize.width ?? undefined,
      height: resize.height ?? undefined,
      fit: resize.fit ?? 'inside',
    });
  }

  if (brightness !== 1.0 || saturation !== 1.0) {
    pipeline = pipeline.modulate({ brightness, saturation });
  }

  if (contrast !== 1.0) {
    const offset = -(128 * contrast) + 128;
    pipeline = pipeline.linear(contrast, offset);
  }

  // Materialize intermediate buffer to know exact dimensions before SVG text composite
  let intermediate = await pipeline.png().toBuffer({ resolveWithObject: true });

  if (textOverlay && textOverlay.text) {
    const w = intermediate.info.width;
    const h = intermediate.info.height;
    const fontSize = textOverlay.fontSize ?? Math.max(16, Math.round(w * 0.05));
    const x = textOverlay.x ?? Math.round(w / 2);
    const y = textOverlay.y ?? Math.round(h - fontSize);
    const color = textOverlay.color ?? '#ffffff';
    const bgColor = textOverlay.bgColor ?? 'rgba(0,0,0,0.55)';
    const safeText = escapeXml(textOverlay.text);

    const svg = `<svg width="${w}" height="${h}" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="${Math.max(0, y - fontSize - 8)}" width="${w}" height="${fontSize + 20}" fill="${bgColor}" />
      <text x="${x}" y="${y}" font-family="DejaVu Sans, sans-serif" font-size="${fontSize}" font-weight="bold" fill="${color}" text-anchor="middle">${safeText}</text>
    </svg>`;

    intermediate = await sharp(intermediate.data)
      .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
      .png()
      .toBuffer({ resolveWithObject: true });
  }

  fs.mkdirSync(path.dirname(absOut), { recursive: true });
  fs.writeFileSync(absOut, intermediate.data);

  const inputAfter = sha256File(absIn);
  const outputInfo = sha256File(absOut);
  const durationMs = Math.round((performance.now() - t0) * 100) / 100;

  return {
    durationMs,
    originalPreserved: inputBefore.sha256 === inputAfter.sha256,
    input: { path: absIn, ...inputBefore },
    output: {
      path: absOut,
      width: intermediate.info.width,
      height: intermediate.info.height,
      channels: intermediate.info.channels,
      format: intermediate.info.format,
      ...outputInfo,
    },
  };
}
