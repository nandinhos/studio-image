import crypto from 'node:crypto';
import fs from 'node:fs';
import { StudioError } from '@nando/contracts';

export interface FileHashResult {
  readonly sha256: string;
  readonly bytes: number;
}

/**
 * Calcula o hash SHA-256 e o tamanho em bytes de um arquivo existente.
 */
export function sha256File(filePath: string): FileHashResult {
  let buf: Buffer;
  try {
    buf = fs.readFileSync(filePath);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') {
      throw new StudioError('STORAGE_NOT_FOUND', `File not found for hashing: ${filePath}`, { filePath });
    }
    throw err;
  }

  return {
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    bytes: buf.length,
  };
}
