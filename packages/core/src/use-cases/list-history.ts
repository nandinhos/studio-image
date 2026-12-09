import { StudioError, type AssetRecord, type ProjectRecord } from '@nando/contracts';
import type { WorkspaceArtifactStore } from '../storage/index.js';

export interface ListHistoryQuery {
  readonly projectId: string;
  readonly focusAssetId?: string;
}

export interface ProjectHistoryResult {
  readonly project: ProjectRecord;
  readonly assets: readonly AssetRecord[];
  readonly lineage: readonly AssetRecord[];
}

/**
 * Lista o histórico cronológico de assets de um projeto e opcionalmente a linhagem de um asset.
 */
export class ListHistoryUseCase {
  constructor(private readonly store: WorkspaceArtifactStore) {}

  async execute(query: ListHistoryQuery): Promise<ProjectHistoryResult> {
    const project = await this.store.getProject(query.projectId);
    if (!project) {
      throw new StudioError('STORAGE_NOT_FOUND', `Project not found: ${query.projectId}`, {
        projectId: query.projectId,
      });
    }

    const assets = await this.store.listAssets(project.id);
    let lineage: readonly AssetRecord[] = [];

    if (query.focusAssetId !== undefined) {
      const focus = await this.store.getAsset(query.focusAssetId);
      if (!focus) {
        throw new StudioError('STORAGE_NOT_FOUND', `Focus asset not found: ${query.focusAssetId}`, {
          assetId: query.focusAssetId,
        });
      }
      if (focus.projectId !== project.id) {
        throw new StudioError('VALIDATION_ERROR', 'Focus asset does not belong to the requested project.', {
          assetId: query.focusAssetId,
          projectId: project.id,
        });
      }
      lineage = await this.store.getAssetLineage(focus.id);
    }

    return {
      project,
      assets,
      lineage,
    };
  }
}
