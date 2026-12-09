import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  StudioError,
  type AssetRecord,
  type IDeterministicProcessor,
  type ImageMimeType,
} from '@nando/contracts';
import { resolveConfinedPath, sha256File } from '../security/index.js';
import type { WorkspaceArtifactStore } from '../storage/index.js';

export interface ImportAssetCommand {
  readonly projectId: string;
  readonly sourcePath: string;
  readonly allowedSourceRootDir?: string;
}

function mimeToExtension(mime: ImageMimeType): string {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/jpeg') return 'jpg';
  return 'webp';
}

/**
 * Importa uma imagem local para a pasta `originals/` do projeto sem alterar o arquivo de origem.
 */
export class ImportAssetUseCase {
  constructor(
    private readonly store: WorkspaceArtifactStore,
    private readonly processor: IDeterministicProcessor,
  ) {}

  async execute(command: ImportAssetCommand): Promise<AssetRecord> {
    const project = await this.store.getProject(command.projectId);
    if (!project) {
      throw new StudioError('STORAGE_NOT_FOUND', `Project not found: ${command.projectId}`, {
        projectId: command.projectId,
      });
    }

    const safeSourcePath =
      command.allowedSourceRootDir !== undefined
        ? resolveConfinedPath(command.allowedSourceRootDir, command.sourcePath)
        : path.resolve(command.sourcePath);

    const integrity = await this.processor.inspectImage(safeSourcePath);
    const ext = mimeToExtension(integrity.mime);
    const relPath = path.posix.join(project.workspaceRelDir, 'originals', `${crypto.randomUUID()}.${ext}`);
    const destPath = this.store.resolveWorkspacePath(relPath);

    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.copyFileSync(safeSourcePath, destPath, fs.constants.COPYFILE_EXCL);

    const destHash = sha256File(destPath);
    const sourceHashAfter = sha256File(safeSourcePath);

    if (destHash.sha256 !== integrity.sha256 || sourceHashAfter.sha256 !== integrity.sha256) {
      fs.rmSync(destPath, { force: true });
      throw new StudioError(
        'SECURITY_ORIGINAL_OVERWRITE',
        'Integrity mismatch detected while importing asset.',
        { expected: integrity.sha256, dest: destHash.sha256, sourceAfter: sourceHashAfter.sha256 },
      );
    }

    try {
      return await this.store.saveAsset({
        projectId: project.id,
        parentAssetId: null,
        originKind: 'imported',
        relPath,
        mime: integrity.mime,
        bytes: destHash.bytes,
        sha256: destHash.sha256,
        width: integrity.dimensions.width,
        height: integrity.dimensions.height,
      });
    } catch (err: unknown) {
      if (fs.existsSync(destPath)) {
        fs.rmSync(destPath, { force: true });
      }
      throw err;
    }
  }
}
