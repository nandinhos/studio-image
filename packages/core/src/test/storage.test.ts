import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { isStudioError } from '@nando/contracts';
import { SqliteDatabase, WorkspaceArtifactStore } from '../index.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nando-store-')));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('@nando/core storage: SqliteDatabase & WorkspaceArtifactStore', () => {
  it('enables WAL mode on file DB and runs idempotent migrations', () => {
    const dir = createTempDir();
    const dbPath = path.join(dir, 'studio.sqlite');

    const db1 = new SqliteDatabase(dbPath);
    assert.equal(db1.getJournalMode(), 'wal');
    assert.equal(db1.getSchemaVersion(), 2);
    db1.close();

    const db2 = new SqliteDatabase(dbPath);
    assert.equal(db2.getSchemaVersion(), 2);
    db2.close();
  });

  it('creates projects with isolated folders and saves asset lineage', async () => {
    const dir = createTempDir();
    const store = new WorkspaceArtifactStore(dir);

    try {
      const project = await store.createProject('Campanha Verão 2026');
      assert.ok(project.id);
      assert.equal(project.name, 'Campanha Verão 2026');
      assert.ok(fs.existsSync(path.join(dir, project.workspaceRelDir, 'originals')));
      assert.ok(fs.existsSync(path.join(dir, project.workspaceRelDir, 'derived')));
      assert.ok(fs.existsSync(path.join(dir, project.workspaceRelDir, 'exports')));

      const projects = await store.listProjects();
      assert.equal(projects.length, 1);
      assert.equal(projects[0]?.id, project.id);

      const rootAsset = await store.saveAsset({
        projectId: project.id,
        parentAssetId: null,
        originKind: 'imported',
        relPath: `${project.workspaceRelDir}/originals/root.png`,
        mime: 'image/png',
        bytes: 1024,
        sha256: 'a'.repeat(64),
        width: 512,
        height: 512,
      });

      const derivedAsset = await store.saveAsset({
        projectId: project.id,
        parentAssetId: rootAsset.id,
        originKind: 'deterministic_edit',
        relPath: `${project.workspaceRelDir}/derived/v1.png`,
        mime: 'image/png',
        bytes: 2048,
        sha256: 'b'.repeat(64),
        width: 512,
        height: 512,
        deterministicParams: { brightness: 1.2, rotate: 90 },
      });

      const listed = await store.listAssets(project.id);
      assert.equal(listed.length, 2);
      assert.equal(listed[0]?.id, rootAsset.id);
      assert.equal(listed[1]?.id, derivedAsset.id);
      assert.deepEqual(listed[1]?.deterministicParams, { brightness: 1.2, rotate: 90 });

      const lineage = await store.getAssetLineage(derivedAsset.id);
      assert.deepEqual(
        lineage.map((a) => a.id),
        [rootAsset.id, derivedAsset.id],
      );
    } finally {
      store.close();
    }
  });

  it('rejects invalid project names, missing projects/parents, cross-project parents, and path traversal', async () => {
    const dir = createTempDir();
    const store = new WorkspaceArtifactStore(dir);

    try {
      await assert.rejects(
        () => store.createProject('   '),
        (err: unknown) => isStudioError(err) && err.code === 'VALIDATION_ERROR',
      );
      await assert.rejects(
        () => store.createProject('x'.repeat(121)),
        (err: unknown) => isStudioError(err) && err.code === 'VALIDATION_ERROR',
      );

      const projectA = await store.createProject('Projeto A');
      const projectB = await store.createProject('Projeto B');

      await assert.rejects(
        () =>
          store.saveAsset({
            projectId: 'missing-project',
            parentAssetId: null,
            originKind: 'imported',
            relPath: 'projects/missing/originals/a.png',
            mime: 'image/png',
            bytes: 100,
            sha256: 'c'.repeat(64),
            width: 10,
            height: 10,
          }),
        (err: unknown) => isStudioError(err) && err.code === 'STORAGE_NOT_FOUND',
      );

      await assert.rejects(
        () =>
          store.saveAsset({
            projectId: projectA.id,
            parentAssetId: 'missing-parent',
            originKind: 'deterministic_edit',
            relPath: `${projectA.workspaceRelDir}/derived/x.png`,
            mime: 'image/png',
            bytes: 100,
            sha256: 'd'.repeat(64),
            width: 10,
            height: 10,
          }),
        (err: unknown) => isStudioError(err) && err.code === 'STORAGE_NOT_FOUND',
      );

      await assert.rejects(
        () =>
          store.saveAsset({
            projectId: projectA.id,
            parentAssetId: null,
            originKind: 'imported',
            relPath: '../outside.png',
            mime: 'image/png',
            bytes: 100,
            sha256: 'e'.repeat(64),
            width: 10,
            height: 10,
          }),
        (err: unknown) => isStudioError(err) && err.code === 'SECURITY_PATH_ISOLATION',
      );

      const assetInA = await store.saveAsset({
        projectId: projectA.id,
        parentAssetId: null,
        originKind: 'imported',
        relPath: `${projectA.workspaceRelDir}/originals/a.png`,
        mime: 'image/png',
        bytes: 100,
        sha256: 'f'.repeat(64),
        width: 10,
        height: 10,
      });

      await assert.rejects(
        () =>
          store.saveAsset({
            projectId: projectB.id,
            parentAssetId: assetInA.id,
            originKind: 'deterministic_edit',
            relPath: `${projectB.workspaceRelDir}/derived/cross.png`,
            mime: 'image/png',
            bytes: 100,
            sha256: '0'.repeat(64),
            width: 10,
            height: 10,
          }),
        (err: unknown) => isStudioError(err) && err.code === 'VALIDATION_ERROR',
      );
    } finally {
      store.close();
    }
  });

  it('persists custom presets, non-sensitive app_settings, and durable jobs', async () => {
    const dir = createTempDir();
    const store = new WorkspaceArtifactStore(dir);

    try {
      const project = await store.createProject('Presets e Jobs');

      const preset = await store.saveCustomPreset({
        name: 'Meu Estilo Retro',
        commands: ['/proedit', '/goldenhour', '/photoreal'],
        photographic: { intensity: 35 },
      });
      assert.ok(preset.id.startsWith('custom-'));
      assert.equal((await store.listCustomPresets()).length, 1);

      await assert.rejects(
        () => store.saveCustomPreset({ name: 'Conflito', commands: ['/anime', '/cartoon3d'] }),
        (err: unknown) => isStudioError(err) && err.code === 'VALIDATION_ERROR',
      );

      assert.equal(await store.deleteCustomPreset(preset.id), true);
      assert.equal((await store.listCustomPresets()).length, 0);

      await store.setSetting('activeProviderId', 'codex-app-server');
      assert.equal(await store.getSetting<string>('activeProviderId'), 'codex-app-server');

      await assert.rejects(
        () => store.setSetting('geminiApiKey', 'forbidden-secret'),
        (err: unknown) => isStudioError(err) && err.code === 'VALIDATION_ERROR',
      );

      const now = new Date().toISOString();
      await store.saveJob(
        {
          id: 'job-boot-1',
          projectId: project.id,
          kind: 'generate',
          status: 'running',
          prompt: 'test',
          sourceAssetId: null,
          resultAssetId: null,
          errorCode: null,
          errorMessage: null,
          createdAt: now,
          updatedAt: now,
        },
        'codex-app-server',
      );

      assert.equal(await store.markInterruptedJobsOnBoot(), 1);
      const reloaded = await store.getJob('job-boot-1');
      assert.equal(reloaded?.status, 'cancelled');
    } finally {
      store.close();
    }
  });

  it('deletes assets cleanly, removes confined files on disk, and reparents derived children', async () => {
    const dir = createTempDir();
    const store = new WorkspaceArtifactStore(dir);

    try {
      const project = await store.createProject('Exclusao Linhagem');
      const v1Path = path.join(dir, project.workspaceRelDir, 'originals', 'v1.png');
      const v2Path = path.join(dir, project.workspaceRelDir, 'derived', 'v2.png');
      const v3Path = path.join(dir, project.workspaceRelDir, 'derived', 'v3.png');
      fs.writeFileSync(v1Path, Buffer.from('v1-bytes'));
      fs.writeFileSync(v2Path, Buffer.from('v2-bytes'));
      fs.writeFileSync(v3Path, Buffer.from('v3-bytes'));

      const v1 = await store.saveAsset({
        projectId: project.id,
        parentAssetId: null,
        originKind: 'imported',
        relPath: `${project.workspaceRelDir}/originals/v1.png`,
        mime: 'image/png',
        bytes: 8,
        sha256: '1'.repeat(64),
        width: 100,
        height: 100,
      });

      const v2 = await store.saveAsset({
        projectId: project.id,
        parentAssetId: v1.id,
        originKind: 'deterministic_edit',
        relPath: `${project.workspaceRelDir}/derived/v2.png`,
        mime: 'image/png',
        bytes: 8,
        sha256: '2'.repeat(64),
        width: 100,
        height: 100,
      });

      const v3 = await store.saveAsset({
        projectId: project.id,
        parentAssetId: v2.id,
        originKind: 'ai_edited',
        relPath: `${project.workspaceRelDir}/derived/v3.png`,
        mime: 'image/png',
        bytes: 8,
        sha256: '3'.repeat(64),
        width: 100,
        height: 100,
      });

      const delMid = await store.deleteAsset(v2.id);
      assert.equal(delMid.deleted, true);
      assert.equal(delMid.assetId, v2.id);
      assert.equal(delMid.reparentedChildren, 1);
      assert.equal(fs.existsSync(v2Path), false);
      assert.equal(fs.existsSync(v1Path), true);
      assert.equal(fs.existsSync(v3Path), true);

      const reloadedV3 = await store.getAsset(v3.id);
      assert.equal(reloadedV3?.parentAssetId, v1.id);
      const lineage = await store.getAssetLineage(v3.id);
      assert.deepEqual(
        lineage.map((a) => a.id),
        [v1.id, v3.id],
      );

      const delLeaf = await store.deleteAsset(v3.id);
      assert.equal(delLeaf.reparentedChildren, 0);
      assert.equal(fs.existsSync(v3Path), false);

      const remaining = await store.listAssets(project.id);
      assert.deepEqual(
        remaining.map((a) => a.id),
        [v1.id],
      );

      await assert.rejects(
        () => store.deleteAsset('inexistente'),
        (err: unknown) => isStudioError(err) && err.code === 'STORAGE_NOT_FOUND',
      );
    } finally {
      store.close();
    }
  });
});
