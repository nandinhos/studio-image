import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  StudioError,
  validateDeterministicParams,
  type AssetRecord,
  type DeterministicAdjustmentParams,
  type IDeterministicProcessor,
} from '@nando/contracts';
import type { WorkspaceArtifactStore } from '../storage/index.js';

export interface ApplyAdjustmentsCommand {
  readonly assetId: string;
  readonly params: DeterministicAdjustmentParams;
}

function outputFormatToExtension(format: DeterministicAdjustmentParams['outputFormat']): string {
  if (format === 'jpeg') return 'jpg';
  if (format === 'webp') return 'webp';
  return 'png';
}

/**
 * Aplica ajustes determinísticos sobre um asset existente, gerando nova versão derivada.
 */
export class ApplyAdjustmentsUseCase {
  constructor(
    private readonly store: WorkspaceArtifactStore,
    private readonly processor: IDeterministicProcessor,
  ) {}

  async execute(command: ApplyAdjustmentsCommand): Promise<AssetRecord> {
    const validatedParams = validateDeterministicParams(command.params);

    const sourceAsset = await this.store.getAsset(command.assetId);
    if (!sourceAsset) {
      throw new StudioError('STORAGE_NOT_FOUND', `Source asset not found: ${command.assetId}`, {
        assetId: command.assetId,
      });
    }

    const project = await this.store.getProject(sourceAsset.projectId);
    if (!project) {
      throw new StudioError('STORAGE_NOT_FOUND', `Project not found: ${sourceAsset.projectId}`, {
        projectId: sourceAsset.projectId,
      });
    }

    const sourceAbsPath = this.store.resolveWorkspacePath(sourceAsset.relPath);
    const ext = outputFormatToExtension(validatedParams.outputFormat);
    const derivedRelPath = path.posix.join(
      project.workspaceRelDir,
      'derived',
      `${crypto.randomUUID()}.${ext}`,
    );
    const derivedAbsPath = this.store.resolveWorkspacePath(derivedRelPath);

    const result = await this.processor.applyAdjustments(sourceAbsPath, derivedAbsPath, validatedParams);

    if (!result.originalPreserved || result.inputSha256 !== sourceAsset.sha256) {
      if (fs.existsSync(derivedAbsPath)) {
        fs.rmSync(derivedAbsPath, { force: true });
      }
      throw new StudioError(
        'SECURITY_ORIGINAL_OVERWRITE',
        'Original asset integrity invariant violated during deterministic edit.',
        { expectedSha256: sourceAsset.sha256, observedSha256: result.inputSha256 },
      );
    }

    try {
      return await this.store.saveAsset({
        projectId: project.id,
        parentAssetId: sourceAsset.id,
        originKind: 'deterministic_edit',
        relPath: derivedRelPath,
        mime: result.output.mime,
        bytes: result.output.bytes,
        sha256: result.output.sha256,
        width: result.output.dimensions.width,
        height: result.output.dimensions.height,
        deterministicParams: validatedParams,
      });
    } catch (err: unknown) {
      if (fs.existsSync(derivedAbsPath)) {
        fs.rmSync(derivedAbsPath, { force: true });
      }
      throw err;
    }
  }
}
