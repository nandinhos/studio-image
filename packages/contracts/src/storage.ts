import type { DeterministicAdjustmentParams, ImageMimeType } from './imaging.js';

export type AssetOriginKind = 'imported' | 'ai_generated' | 'ai_edited' | 'deterministic_edit';

export interface ProjectRecord {
  readonly id: string;
  readonly name: string;
  readonly workspaceRelDir: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface AssetRecord {
  readonly id: string;
  readonly projectId: string;
  readonly parentAssetId: string | null;
  readonly originKind: AssetOriginKind;
  readonly relPath: string;
  readonly mime: ImageMimeType;
  readonly bytes: number;
  readonly sha256: string;
  readonly width: number;
  readonly height: number;
  readonly providerId: string | null;
  readonly prompt: string | null;
  readonly revisedPrompt: string | null;
  readonly deterministicParams: DeterministicAdjustmentParams | null;
  readonly createdAt: string;
}

export interface SaveAssetInput {
  readonly projectId: string;
  readonly parentAssetId: string | null;
  readonly originKind: AssetOriginKind;
  readonly relPath: string;
  readonly mime: ImageMimeType;
  readonly bytes: number;
  readonly sha256: string;
  readonly width: number;
  readonly height: number;
  readonly providerId?: string | null;
  readonly prompt?: string | null;
  readonly revisedPrompt?: string | null;
  readonly deterministicParams?: DeterministicAdjustmentParams | null;
}

export interface DeleteAssetResult {
  readonly deleted: boolean;
  readonly assetId: string;
  readonly reparentedChildren: number;
  readonly removedFilePath: string | null;
}

/** Contrato de persistência local (SQLite + Workspace FS). */
export interface IArtifactStore {
  createProject(name: string): Promise<ProjectRecord>;
  listProjects(): Promise<readonly ProjectRecord[]>;
  getProject(projectId: string): Promise<ProjectRecord | null>;
  saveAsset(input: SaveAssetInput): Promise<AssetRecord>;
  getAsset(assetId: string): Promise<AssetRecord | null>;
  listAssets(projectId: string): Promise<readonly AssetRecord[]>;
  deleteAsset?(assetId: string): Promise<DeleteAssetResult>;
}
