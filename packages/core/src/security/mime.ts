import fs from 'node:fs';
import { StudioError, type ImageMimeType } from '@nando/contracts';

/**
 * Detecta o MIME de imagem pelos magic bytes (PNG, JPEG ou WEBP).
 */
export function detectImageMime(buffer: Uint8Array): ImageMimeType | null {
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  if (
    buffer.length >= 12 &&
    buffer[0] === 0x52 && // R
    buffer[1] === 0x49 && // I
    buffer[2] === 0x46 && // F
    buffer[3] === 0x46 && // F
    buffer[8] === 0x57 && // W
    buffer[9] === 0x45 && // E
    buffer[10] === 0x42 && // B
    buffer[11] === 0x50 // P
  ) {
    return 'image/webp';
  }

  return null;
}

/**
 * Valida que o buffer possui magic bytes de imagem suportada (PNG/JPEG/WEBP).
 */
export function assertImageMime(buffer: Uint8Array, label = 'buffer'): ImageMimeType {
  const mime = detectImageMime(buffer);
  if (!mime) {
    throw new StudioError('SECURITY_INVALID_MIME', `Invalid or unsupported image magic bytes for ${label}.`, {
      label,
      byteLength: buffer.length,
    });
  }
  return mime;
}

/**
 * Lê apenas os primeiros 16 bytes do arquivo e detecta o MIME pelos magic bytes.
 */
export function detectImageMimeFromFile(filePath: string): ImageMimeType | null {
  let fd: number;
  try {
    fd = fs.openSync(filePath, 'r');
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      throw new StudioError('STORAGE_NOT_FOUND', `Image file not found: ${filePath}`, { filePath });
    }
    throw err;
  }

  try {
    const header = Buffer.alloc(16);
    const bytesRead = fs.readSync(fd, header, 0, 16, 0);
    return detectImageMime(header.subarray(0, bytesRead));
  } finally {
    fs.closeSync(fd);
  }
}
