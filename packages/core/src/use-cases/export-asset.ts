import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { StudioError } from '@nando/contracts';
import { resolveConfinedPath, sha256File } from '../security/index.js';
import type { WorkspaceArtifactStore } from '../storage/index.js';

export interface ExportAssetCommand {
  readonly assetId: string;
  readonly destinationPath: string;
  readonly allowedExportRootDir?: string;
  readonly overwrite?: boolean;
}

export interface ExportAssetResult {
  readonly assetId: string;
  readonly exportedPath: string;
  readonly sha256: string;
  readonly bytes: number;
}

/**
 * Exporta um asset persistido para um diretório autorizado, preservando integridade SHA-256.
 */
export class ExportAssetUseCase {
  constructor(private readonly store: WorkspaceArtifactStore) {}

  async execute(command: ExportAssetCommand): Promise<ExportAssetResult> {
    const asset = await this.store.getAsset(command.assetId);
    if (!asset) {
      throw new StudioError('STORAGE_NOT_FOUND', `Asset not found: ${command.assetId}`, {
        assetId: command.assetId,
      });
    }

    const sourceAbsPath = this.store.resolveWorkspacePath(asset.relPath);
    const sourceHash = sha256File(sourceAbsPath);
    if (sourceHash.sha256 !== asset.sha256) {
      throw new StudioError('SECURITY_ORIGINAL_OVERWRITE', 'Stored asset SHA-256 mismatch before export.', {
        expected: asset.sha256,
        actual: sourceHash.sha256,
      });
    }

    const destAbsPath =
      command.allowedExportRootDir !== undefined
        ? resolveConfinedPath(command.allowedExportRootDir, command.destinationPath)
        : path.resolve(command.destinationPath);

    if (path.resolve(sourceAbsPath) === path.resolve(destAbsPath)) {
      throw new StudioError(
        'SECURITY_ORIGINAL_OVERWRITE',
        'Export destination cannot overwrite workspace source asset.',
        { destinationPath: destAbsPath },
      );
    }

    if (fs.existsSync(destAbsPath) && command.overwrite !== true) {
      throw new StudioError(
        'SECURITY_ORIGINAL_OVERWRITE',
        `Export destination already exists and overwrite is disabled: ${destAbsPath}`,
        { destinationPath: destAbsPath },
      );
    }

    const destDir = path.dirname(destAbsPath);
    fs.mkdirSync(destDir, { recursive: true });
    const tmpDest = path.join(destDir, `.tmp-export-${crypto.randomUUID()}`);

    try {
      fs.copyFileSync(sourceAbsPath, tmpDest);
      fs.renameSync(tmpDest, destAbsPath);
    } catch (err: unknown) {
      if (fs.existsSync(tmpDest)) {
        fs.rmSync(tmpDest, { force: true });
      }
      throw err;
    }

    const exportedHash = sha256File(destAbsPath);
    if (exportedHash.sha256 !== asset.sha256) {
      throw new StudioError('SECURITY_ORIGINAL_OVERWRITE', 'Exported file SHA-256 verification failed.', {
        expected: asset.sha256,
        actual: exportedHash.sha256,
      });
    }

    return {
      assetId: asset.id,
      exportedPath: destAbsPath,
      sha256: exportedHash.sha256,
      bytes: exportedHash.bytes,
    };
  }
}
