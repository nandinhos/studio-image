import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

interface Migration {
  readonly version: number;
  readonly name: string;
  readonly upSql: string;
}

const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: '001_initial_schema',
    upSql: `
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        workspace_rel_dir TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS assets (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        parent_asset_id TEXT NULL REFERENCES assets(id) ON DELETE RESTRICT,
        origin_kind TEXT NOT NULL CHECK (
          origin_kind IN ('imported', 'ai_generated', 'ai_edited', 'deterministic_edit')
        ),
        rel_path TEXT NOT NULL,
        mime TEXT NOT NULL CHECK (mime IN ('image/png', 'image/jpeg', 'image/webp')),
        bytes INTEGER NOT NULL CHECK (bytes > 0),
        sha256 TEXT NOT NULL,
        width INTEGER NOT NULL CHECK (width > 0),
        height INTEGER NOT NULL CHECK (height > 0),
        provider_id TEXT NULL,
        prompt TEXT NULL,
        revised_prompt TEXT NULL,
        deterministic_params_json TEXT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (project_id, rel_path)
      );

      CREATE INDEX IF NOT EXISTS idx_assets_project_created
        ON assets(project_id, created_at ASC);

      CREATE INDEX IF NOT EXISTS idx_assets_parent
        ON assets(parent_asset_id);
    `,
  },
  {
    version: 2,
    name: '002_v1_studio_metadata',
    upSql: `
      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
        provider_id TEXT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('generate', 'edit')),
        status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled')),
        prompt TEXT NOT NULL,
        source_asset_id TEXT NULL REFERENCES assets(id) ON DELETE SET NULL,
        result_asset_id TEXT NULL REFERENCES assets(id) ON DELETE SET NULL,
        error_code TEXT NULL,
        error_message TEXT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_jobs_project_created
        ON jobs(project_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS custom_presets (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        commands_json TEXT NOT NULL,
        photographic_json TEXT NOT NULL,
        preservation_json TEXT NOT NULL,
        artistic_direction TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
];

/**
 * Wrapper sobre `node:sqlite` (`DatabaseSync`) com WAL mode, foreign keys e migrações incrementais.
 */
export class SqliteDatabase {
  private readonly db: DatabaseSync;
  private readonly inMemory: boolean;
  private closed = false;

  constructor(dbPath: string) {
    this.inMemory = dbPath === ':memory:';
    if (!this.inMemory) {
      fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
    }

    this.db = new DatabaseSync(dbPath, {
      enableForeignKeyConstraints: true,
      timeout: 5000,
    });

    this.db.exec('PRAGMA foreign_keys = ON;');
    if (!this.inMemory) {
      this.db.exec('PRAGMA journal_mode = WAL;');
      this.db.exec('PRAGMA synchronous = NORMAL;');
    }

    this.applyMigrations();
  }

  get connection(): DatabaseSync {
    return this.db;
  }

  getJournalMode(): string {
    const row = this.db.prepare('PRAGMA journal_mode;').get() as Record<string, unknown> | undefined;
    const mode = row?.journal_mode;
    return typeof mode === 'string' ? mode.toLowerCase() : 'unknown';
  }

  getSchemaVersion(): number {
    const row = this.db
      .prepare('SELECT COALESCE(MAX(version), 0) AS version FROM schema_migrations;')
      .get() as Record<string, unknown> | undefined;
    const version = row?.version;
    return typeof version === 'number' ? version : Number(version ?? 0);
  }

  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      this.db.exec('COMMIT;');
      return result;
    } catch (err: unknown) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  close(): void {
    if (!this.closed) {
      this.db.close();
      this.closed = true;
    }
  }

  private applyMigrations(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);

    const appliedRows = this.db
      .prepare('SELECT version FROM schema_migrations ORDER BY version ASC;')
      .all() as Array<Record<string, unknown>>;

    const appliedVersions = new Set<number>(
      appliedRows
        .map((r) => r.version)
        .filter((v): v is number => typeof v === 'number'),
    );

    const insertMigration = this.db.prepare(
      'INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?);',
    );

    for (const migration of MIGRATIONS) {
      if (appliedVersions.has(migration.version)) {
        continue;
      }
      this.transaction(() => {
        this.db.exec(migration.upSql);
        insertMigration.run(migration.version, migration.name, new Date().toISOString());
      });
    }
  }
}
