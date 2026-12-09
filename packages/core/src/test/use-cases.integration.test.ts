import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import sharp from 'sharp';
import { isStudioError } from '@nando/contracts';
import {
  ApplyAdjustmentsUseCase,
  ExportAssetUseCase,
  ImportAssetUseCase,
  ListHistoryUseCase,
  SharpPipeline,
  WorkspaceArtifactStore,
  sha256File,
} from '../index.js';

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

async function createSamplePng(filePath: string, width = 160, height = 120): Promise<void> {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  await sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 220, g: 140, b: 40, alpha: 1 },
    },
  })
    .png()
    .toFile(filePath);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('@nando/core integration: deterministic use-cases', () => {
  it('runs Import -> Adjust v1 -> Adjust v2 -> ListHistory -> Export preserving all originals', async () => {
    const workspaceDir = createTempDir('nando-ws-');
    const incomingDir = createTempDir('nando-in-');
    const exportDir = createTempDir('nando-out-');

    const incomingFile = path.join(incomingDir, 'photo.png');
    await createSamplePng(incomingFile, 160, 120);
    const incomingBefore = sha256File(incomingFile);

    const store = new WorkspaceArtifactStore(workspaceDir);
    const processor = new SharpPipeline({ rootDir: workspaceDir });
    const importProcessor = new SharpPipeline();

    try {
      const project = await store.createProject('Produto Café');

      const importUc = new ImportAssetUseCase(store, importProcessor);
      const rootAsset = await importUc.execute({
        projectId: project.id,
        sourcePath: 'photo.png',
        allowedSourceRootDir: incomingDir,
      });

      assert.equal(rootAsset.originKind, 'imported');
      assert.equal(rootAsset.parentAssetId, null);
      assert.equal(rootAsset.sha256, incomingBefore.sha256);
      assert.equal(sha256File(incomingFile).sha256, incomingBefore.sha256);

      const rootWorkspaceFile = store.resolveWorkspacePath(rootAsset.relPath);
      assert.equal(sha256File(rootWorkspaceFile).sha256, rootAsset.sha256);

      const adjustUc = new ApplyAdjustmentsUseCase(store, processor);
      const v1 = await adjustUc.execute({
        assetId: rootAsset.id,
        params: { brightness: 1.15, contrast: 1.05, rotate: 90 },
      });

      assert.equal(v1.originKind, 'deterministic_edit');
      assert.equal(v1.parentAssetId, rootAsset.id);
      assert.equal(v1.width, 120);
      assert.equal(v1.height, 160);
      assert.equal(sha256File(rootWorkspaceFile).sha256, rootAsset.sha256);

      const v1WorkspaceFile = store.resolveWorkspacePath(v1.relPath);
      const v1Before = sha256File(v1WorkspaceFile);

      const v2 = await adjustUc.execute({
        assetId: v1.id,
        params: {
          saturation: 0.8,
          textOverlay: { text: 'Edição Especial' },
          outputFormat: 'webp',
        },
      });

      assert.equal(v2.parentAssetId, v1.id);
      assert.equal(v2.mime, 'image/webp');
      assert.equal(sha256File(v1WorkspaceFile).sha256, v1Before.sha256);
      assert.equal(sha256File(rootWorkspaceFile).sha256, rootAsset.sha256);

      const historyUc = new ListHistoryUseCase(store);
      const history = await historyUc.execute({
        projectId: project.id,
        focusAssetId: v2.id,
      });

      assert.equal(history.assets.length, 3);
      assert.deepEqual(
        history.lineage.map((a) => a.id),
        [rootAsset.id, v1.id, v2.id],
      );

      const exportUc = new ExportAssetUseCase(store);
      const exported = await exportUc.execute({
        assetId: v2.id,
        destinationPath: 'final/cafe-v2.webp',
        allowedExportRootDir: exportDir,
      });

      assert.equal(exported.sha256, v2.sha256);
      assert.equal(sha256File(exported.exportedPath).sha256, v2.sha256);
    } finally {
      store.close();
    }
  });

  it('rejects spoofed MIME on import, traversal on import/export, overwrite on export, and missing records', async () => {
    const workspaceDir = createTempDir('nando-ws-neg-');
    const incomingDir = createTempDir('nando-in-neg-');
    const exportDir = createTempDir('nando-out-neg-');

    const spoofed = path.join(incomingDir, 'fake.png');
    fs.writeFileSync(spoofed, 'not a real png');

    const valid = path.join(incomingDir, 'valid.png');
    await createSamplePng(valid);

    const store = new WorkspaceArtifactStore(workspaceDir);
    const processor = new SharpPipeline();

    try {
      const project = await store.createProject('Negativos');
      const importUc = new ImportAssetUseCase(store, processor);
      const exportUc = new ExportAssetUseCase(store);
      const adjustUc = new ApplyAdjustmentsUseCase(store, processor);
      const historyUc = new ListHistoryUseCase(store);

      await assert.rejects(
        () =>
          importUc.execute({
            projectId: project.id,
            sourcePath: 'fake.png',
            allowedSourceRootDir: incomingDir,
          }),
        (err: unknown) => isStudioError(err) && err.code === 'SECURITY_INVALID_MIME',
      );
      assert.equal((await store.listAssets(project.id)).length, 0);

      await assert.rejects(
        () =>
          importUc.execute({
            projectId: project.id,
            sourcePath: '../outside.png',
            allowedSourceRootDir: incomingDir,
          }),
        (err: unknown) => isStudioError(err) && err.code === 'SECURITY_PATH_ISOLATION',
      );

      const imported = await importUc.execute({
        projectId: project.id,
        sourcePath: 'valid.png',
        allowedSourceRootDir: incomingDir,
      });

      await assert.rejects(
        () =>
          exportUc.execute({
            assetId: imported.id,
            destinationPath: '../escape.png',
            allowedExportRootDir: exportDir,
          }),
        (err: unknown) => isStudioError(err) && err.code === 'SECURITY_PATH_ISOLATION',
      );

      const existingExport = path.join(exportDir, 'already.png');
      fs.writeFileSync(existingExport, 'existing');
      await assert.rejects(
        () =>
          exportUc.execute({
            assetId: imported.id,
            destinationPath: 'already.png',
            allowedExportRootDir: exportDir,
          }),
        (err: unknown) => isStudioError(err) && err.code === 'SECURITY_ORIGINAL_OVERWRITE',
      );

      await assert.rejects(
        () => adjustUc.execute({ assetId: 'missing-asset', params: { brightness: 1.1 } }),
        (err: unknown) => isStudioError(err) && err.code === 'STORAGE_NOT_FOUND',
      );

      await assert.rejects(
        () => historyUc.execute({ projectId: 'missing-project' }),
        (err: unknown) => isStudioError(err) && err.code === 'STORAGE_NOT_FOUND',
      );
    } finally {
      store.close();
    }
  });
});
