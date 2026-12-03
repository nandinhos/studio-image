import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  StudioError,
  isSupportedImageMime,
  type AssetOriginKind,
  type AssetRecord,
  type DeterministicAdjustmentParams,
  type IArtifactStore,
  type ImageMimeType,
  type ProjectRecord,
  type SaveAssetInput,
} from '@nando/contracts';
import { resolveConfinedPath } from '../security/index.js';
import { SqliteDatabase } from './sqlite-database.js';

type SqlRow = Record<string, unknown>;

const VALID_ORIGIN_KINDS: ReadonlySet<string> = new Set<AssetOriginKind>([
  'imported',
  'ai_generated',
  'ai_edited',
  'deterministic_edit',
]);

function readRequiredString(row: SqlRow, field: string): string {
  const value = row[field];
  if (typeof value !== 'string') {
    throw new StudioError('VALIDATION_ERROR', `Expected string column "${field}" in SQLite row.`);
  }
  return value;
}

function readNullableString(row: SqlRow, field: string): string | null {
  const value = row[field];
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') {
    throw new StudioError('VALIDATION_ERROR', `Expected nullable string column "${field}" in SQLite row.`);
  }
  return value;
}

function readRequiredNumber(row: SqlRow, field: string): number {
  const value = row[field];
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  throw new StudioError('VALIDATION_ERROR', `Expected numeric column "${field}" in SQLite row.`);
}

function mapProjectRow(row: SqlRow): ProjectRecord {
  return {
    id: readRequiredString(row, 'id'),
    name: readRequiredString(row, 'name'),
    workspaceRelDir: readRequiredString(row, 'workspace_rel_dir'),
    createdAt: readRequiredString(row, 'created_at'),
    updatedAt: readRequiredString(row, 'updated_at'),
  };
}

function parseOriginKind(raw: string): AssetOriginKind {
  if (!VALID_ORIGIN_KINDS.has(raw)) {
    throw new StudioError('VALIDATION_ERROR', `Invalid asset origin_kind in database: ${raw}`);
  }
  return raw as AssetOriginKind;
}

function parseMime(raw: string): ImageMimeType {
  if (!isSupportedImageMime(raw)) {
    throw new StudioError('SECURITY_INVALID_MIME', `Invalid asset mime in database: ${raw}`);
  }
  return raw;
}

function parseDeterministicParams(raw: string | null): DeterministicAdjustmentParams | null {
  if (raw === null) return null;
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new StudioError('VALIDATION_ERROR', 'Corrupted deterministic_params_json in SQLite row.');
  }
  return parsed as DeterministicAdjustmentParams;
}

function mapAssetRow(row: SqlRow): AssetRecord {
  return {
    id: readRequiredString(row, 'id'),
    projectId: readRequiredString(row, 'project_id'),
    parentAssetId: readNullableString(row, 'parent_asset_id'),
    originKind: parseOriginKind(readRequiredString(row, 'origin_kind')),
    relPath: readRequiredString(row, 'rel_path'),
    mime: parseMime(readRequiredString(row, 'mime')),
    bytes: readRequiredNumber(row, 'bytes'),
    sha256: readRequiredString(row, 'sha256'),
    width: readRequiredNumber(row, 'width'),
    height: readRequiredNumber(row, 'height'),
    providerId: readNullableString(row, 'provider_id'),
    prompt: readNullableString(row, 'prompt'),
    revisedPrompt: readNullableString(row, 'revised_prompt'),
    deterministicParams: parseDeterministicParams(readNullableString(row, 'deterministic_params_json')),
    createdAt: readRequiredString(row, 'created_at'),
  };
}

function slugifyProjectName(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug.length > 0 ? slug : 'project';
}

/**
 * Store local ACID baseado em `node:sqlite` + diretórios confinados no workspace.
 */
export class WorkspaceArtifactStore implements IArtifactStore {
  private readonly realRoot: string;
  private readonly db: SqliteDatabase;
  private readonly ownsDb: boolean;

  constructor(workspaceRootDir: string, db?: SqliteDatabase) {
    const resolved = path.resolve(workspaceRootDir);
    fs.mkdirSync(resolved, { recursive: true });
    this.realRoot = fs.realpathSync(resolved);

    if (db !== undefined) {
      this.db = db;
      this.ownsDb = false;
    } else {
      this.db = new SqliteDatabase(path.join(this.realRoot, 'studio.sqlite'));
      this.ownsDb = true;
    }
  }

  get rootDir(): string {
    return this.realRoot;
  }

  get database(): SqliteDatabase {
    return this.db;
  }

  resolveWorkspacePath(relPath: string): string {
    return resolveConfinedPath(this.realRoot, relPath);
  }

  close(): void {
    if (this.ownsDb) {
      this.db.close();
    }
  }

  async createProject(name: string): Promise<ProjectRecord> {
    const normalized = name.trim();
    if (normalized.length < 1 || normalized.length > 120) {
      throw new StudioError('VALIDATION_ERROR', 'Project name must be between 1 and 120 characters.');
    }

    const id = crypto.randomUUID();
    const slug = slugifyProjectName(normalized);
    const workspaceRelDir = path.posix.join('projects', `${slug}-${id.slice(0, 8)}`);

    const projectDir = resolveConfinedPath(this.realRoot, workspaceRelDir);
    fs.mkdirSync(path.join(projectDir, 'originals'), { recursive: true });
    fs.mkdirSync(path.join(projectDir, 'derived'), { recursive: true });
    fs.mkdirSync(path.join(projectDir, 'exports'), { recursive: true });

    const now = new Date().toISOString();
    this.db.connection
      .prepare(
        `INSERT INTO projects (id, name, workspace_rel_dir, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?);`,
      )
      .run(id, normalized, workspaceRelDir, now, now);

    return {
      id,
      name: normalized,
      workspaceRelDir,
      createdAt: now,
      updatedAt: now,
    };
  }

  async listProjects(): Promise<readonly ProjectRecord[]> {
    const rows = this.db.connection
      .prepare('SELECT * FROM projects ORDER BY created_at DESC, rowid DESC;')
      .all() as SqlRow[];
    return rows.map(mapProjectRow);
  }

  async getProject(projectId: string): Promise<ProjectRecord | null> {
    const row = this.db.connection
      .prepare('SELECT * FROM projects WHERE id = ?;')
      .get(projectId) as SqlRow | undefined;
    return row ? mapProjectRow(row) : null;
  }

  async saveAsset(input: SaveAssetInput): Promise<AssetRecord> {
    const project = await this.getProject(input.projectId);
    if (!project) {
      throw new StudioError('STORAGE_NOT_FOUND', `Project not found: ${input.projectId}`, {
        projectId: input.projectId,
      });
    }

    if (!isSupportedImageMime(input.mime)) {
      throw new StudioError('SECURITY_INVALID_MIME', `Unsupported asset MIME: ${input.mime}`, {
        mime: input.mime,
      });
    }

    // Valida confinamento de relPath dentro do workspace
    resolveConfinedPath(this.realRoot, input.relPath);

    if (input.parentAssetId !== null) {
      const parent = await this.getAsset(input.parentAssetId);
      if (!parent) {
        throw new StudioError('STORAGE_NOT_FOUND', `Parent asset not found: ${input.parentAssetId}`, {
          parentAssetId: input.parentAssetId,
        });
      }
      if (parent.projectId !== input.projectId) {
        throw new StudioError(
          'VALIDATION_ERROR',
          'Parent asset belongs to a different project.',
          { parentAssetId: input.parentAssetId, projectId: input.projectId },
        );
      }
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    const paramsJson =
      input.deterministicParams !== undefined && input.deterministicParams !== null
        ? JSON.stringify(input.deterministicParams)
        : null;

    this.db.transaction(() => {
      this.db.connection
        .prepare(
          `INSERT INTO assets (
            id, project_id, parent_asset_id, origin_kind, rel_path, mime,
            bytes, sha256, width, height, provider_id, prompt, revised_prompt,
            deterministic_params_json, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        )
        .run(
          id,
          input.projectId,
          input.parentAssetId,
          input.originKind,
          input.relPath,
          input.mime,
          input.bytes,
          input.sha256,
          input.width,
          input.height,
          input.providerId ?? null,
          input.prompt ?? null,
          input.revisedPrompt ?? null,
          paramsJson,
          now,
        );

      this.db.connection
        .prepare('UPDATE projects SET updated_at = ? WHERE id = ?;')
        .run(now, input.projectId);
    });

    const saved = await this.getAsset(id);
    if (!saved) {
      throw new StudioError('STORAGE_NOT_FOUND', `Failed to reload saved asset: ${id}`);
    }
    return saved;
  }

  async getAsset(assetId: string): Promise<AssetRecord | null> {
    const row = this.db.connection
      .prepare('SELECT * FROM assets WHERE id = ?;')
      .get(assetId) as SqlRow | undefined;
    return row ? mapAssetRow(row) : null;
  }

  async listAssets(projectId: string): Promise<readonly AssetRecord[]> {
    const rows = this.db.connection
      .prepare('SELECT * FROM assets WHERE project_id = ? ORDER BY created_at ASC, rowid ASC;')
      .all(projectId) as SqlRow[];
    return rows.map(mapAssetRow);
  }

  /**
   * Retorna a linhagem ordenada da raiz até o asset informado (`[root, ..., asset]`).
   */
  async getAssetLineage(assetId: string): Promise<readonly AssetRecord[]> {
    const chain: AssetRecord[] = [];
    const visited = new Set<string>();
    let currentId: string | null = assetId;

    while (currentId !== null) {
      if (visited.has(currentId)) {
        throw new StudioError('VALIDATION_ERROR', `Cycle detected in asset lineage at ${currentId}`);
      }
      visited.add(currentId);

      const asset = await this.getAsset(currentId);
      if (!asset) {
        throw new StudioError('STORAGE_NOT_FOUND', `Asset not found in lineage: ${currentId}`, {
          assetId: currentId,
        });
      }
      chain.push(asset);
      currentId = asset.parentAssetId;
    }

    return chain.reverse();
  }
}
