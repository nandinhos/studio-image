import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import sharp from 'sharp';
import type {
  AccountStatus,
  ComposedPromptResult,
  GeneratedArtifactCandidate,
  IImageProviderAdapter,
  ImageEditRequest,
  ImageGenerationRequest,
  JobRecord,
  ProjectRecord,
  ProviderCapabilities,
  ProviderModelInfo,
  ProviderProgressEvent,
  SmartPresetRecord,
} from '@nando/contracts';
import { SharpPipeline, WorkspaceArtifactStore } from '@nando/core';
import { ProviderRegistry, createStudioServer } from '../index.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nando-phase-b-')));
  tempDirs.push(dir);
  return dir;
}

class RegistryMockAdapter implements IImageProviderAdapter {
  constructor(
    readonly providerId: string,
    private readonly authenticated: boolean,
    private readonly tempRoot: string,
  ) {}

  async getCapabilities(): Promise<ProviderCapabilities> {
    return {
      providerId: this.providerId,
      imageGeneration: true,
      imageEditing: true,
      streamingProgress: true,
      supportsCancel: true,
    };
  }

  async getAccountStatus(): Promise<AccountStatus> {
    return {
      authenticated: this.authenticated,
      authMode: this.authenticated ? 'chatgpt_individual' : 'unauthenticated',
      planType: this.authenticated ? 'plus' : null,
      rateLimits: null,
    };
  }

  async listModels(): Promise<readonly ProviderModelInfo[]> {
    return [{ id: `${this.providerId}-default`, displayName: this.providerId, isDefault: true, inputModalities: ['text', 'image'] }];
  }

  async generate(
    request: ImageGenerationRequest,
    onProgress: (event: ProviderProgressEvent) => void,
  ): Promise<GeneratedArtifactCandidate> {
    onProgress({
      jobId: request.jobId,
      phase: 'generating',
      message: `Generating via ${this.providerId}`,
      timestamp: new Date().toISOString(),
    });
    fs.mkdirSync(this.tempRoot, { recursive: true });
    const out = path.join(this.tempRoot, `${request.jobId}.png`);
    await sharp({
      create: { width: 32, height: 32, channels: 4, background: { r: 80, g: 120, b: 210, alpha: 1 } },
    })
      .png()
      .toFile(out);
    return { tempFilePath: out, generationId: `gen-${this.providerId}`, revisedPrompt: `used:${this.providerId}` };
  }

  async edit(
    request: ImageEditRequest,
    onProgress: (event: ProviderProgressEvent) => void,
  ): Promise<GeneratedArtifactCandidate> {
    return this.generate(
      { jobId: request.jobId, prompt: request.prompt, workspaceDir: request.workspaceDir },
      onProgress,
    );
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('@nando/server: Phase B E2E (catalog, compose, presets, settings, providers)', () => {
  it('exposes catalog, prompt composer, presets CRUD, safe settings, and multi-provider jobs', async () => {
    const dir = createTempDir();
    const store = new WorkspaceArtifactStore(dir);
    const processor = new SharpPipeline({ rootDir: dir });

    const registry = new ProviderRegistry();
    registry.register({
      id: 'codex-app-server',
      displayName: 'ChatGPT (Codex OAuth)',
      adapter: new RegistryMockAdapter('codex-app-server', false, path.join(dir, '.tmp-codex')),
    });
    registry.register({
      id: 'google-gemini',
      displayName: 'Google Gemini / Imagen',
      adapter: new RegistryMockAdapter('google-gemini', true, path.join(dir, '.tmp-gemini')),
    });

    const server = await createStudioServer({
      store,
      processor,
      providerRegistry: registry,
    });

    const headers = {
      Authorization: `Bearer ${server.token}`,
      'Content-Type': 'application/json',
    };

    try {
      // 1. Catalog
      const catRes = await fetch(`${server.baseUrl}/api/prompt/catalog`, { headers });
      assert.equal(catRes.status, 200);
      const catJson = (await catRes.json()) as { studios: unknown[]; commands: unknown[] };
      assert.equal(catJson.studios.length, 8);
      assert.equal(catJson.commands.length, 37);

      // 2. Compose + conflict check
      const composeOk = await fetch(`${server.baseUrl}/api/prompt/compose`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mode: 'edit',
          commands: ['/proedit', '/goldenhour', '/photoreal'],
          photographic: { intensity: 30 },
        }),
      });
      assert.equal(composeOk.status, 200);
      const composed = (await composeOk.json()) as ComposedPromptResult;
      assert.equal(composed.intensityBand, 'subtle');
      assert.ok(composed.technicalPrompt.includes('/goldenhour'));

      const composeConflict = await fetch(`${server.baseUrl}/api/prompt/compose`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mode: 'edit',
          commands: ['/anime', '/cartoon3d'],
        }),
      });
      assert.equal(composeConflict.status, 400);

      // 3. Presets (8 built-in + custom CRUD)
      const listPresets1 = await fetch(`${server.baseUrl}/api/presets`, { headers });
      assert.equal(((await listPresets1.json()) as { presets: SmartPresetRecord[] }).presets.length, 8);

      const createPreset = await fetch(`${server.baseUrl}/api/presets`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: 'Preset E2E',
          commands: ['/proedit', '/rimlight'],
          photographic: { intensity: 40 },
        }),
      });
      assert.equal(createPreset.status, 201);
      const { preset: customPreset } = (await createPreset.json()) as { preset: SmartPresetRecord };

      const deleteBuiltin = await fetch(`${server.baseUrl}/api/presets/fotografia-premium`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${server.token}` },
      });
      assert.equal(deleteBuiltin.status, 400);

      const deleteCustom = await fetch(`${server.baseUrl}/api/presets/${customPreset.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${server.token}` },
      });
      assert.equal(deleteCustom.status, 200);

      // 4. Settings (blocks sensitive keys)
      const badSetting = await fetch(`${server.baseUrl}/api/settings`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ geminiApiKey: 'secret-123' }),
      });
      assert.equal(badSetting.status, 400);

      const okSetting = await fetch(`${server.baseUrl}/api/settings`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({ activeProviderId: 'auto' }),
      });
      assert.equal(okSetting.status, 200);

      // 5. Providers & auto-routing to authenticated google-gemini
      const provRes = await fetch(`${server.baseUrl}/api/providers`, { headers });
      assert.equal(provRes.status, 200);
      const provJson = (await provRes.json()) as { providers: Array<{ id: string }>; activeProviderId: string };
      assert.equal(provJson.providers.length, 2);
      assert.equal(provJson.activeProviderId, 'auto');

      const projRes = await fetch(`${server.baseUrl}/api/projects`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: 'MultiProvider' }),
      });
      const { project } = (await projRes.json()) as { project: ProjectRecord };

      const jobRes = await fetch(`${server.baseUrl}/api/jobs/generate`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          projectId: project.id,
          prompt: composed.technicalPrompt,
          providerId: 'auto',
        }),
      });
      assert.equal(jobRes.status, 202);
      const { job } = (await jobRes.json()) as { job: JobRecord };

      // Poll briefly until completed in SQLite
      let finalJob: JobRecord | null = null;
      for (let i = 0; i < 40; i += 1) {
        await new Promise((r) => setTimeout(r, 25));
        const check = await fetch(`${server.baseUrl}/api/jobs/${job.id}`, { headers });
        const body = (await check.json()) as { job: JobRecord };
        if (body.job.status === 'completed') {
          finalJob = body.job;
          break;
        }
      }
      assert.equal(finalJob?.status, 'completed');
      assert.ok(finalJob?.resultAssetId);

      const persistedAsset = await store.getAsset(finalJob.resultAssetId);
      assert.equal(persistedAsset?.providerId, 'google-gemini');
      assert.equal((await store.getJob(job.id))?.status, 'completed');
    } finally {
      await server.close();
      store.close();
    }
  });

  it('deletes an intermediate project asset via DELETE /api/assets/:id, removes file, and reparents children', async () => {
    const dir = createTempDir();
    const store = new WorkspaceArtifactStore(dir);
    const registry = new ProviderRegistry();
    registry.register({
      id: 'codex-app-server',
      displayName: 'ChatGPT (Codex OAuth)',
      adapter: new RegistryMockAdapter('codex-app-server', true, path.join(dir, '.tmp-codex')),
    });

    const server = await createStudioServer({
      store,
      processor: new SharpPipeline({ rootDir: dir }),
      providerRegistry: registry,
      sessionToken: 'f'.repeat(32),
    });

    try {
      const headers = {
        Authorization: `Bearer ${server.token}`,
        'Content-Type': 'application/json',
      };

      const projRes = await fetch(`${server.baseUrl}/api/projects`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ name: 'Delete Asset E2E' }),
      });
      assert.equal(projRes.status, 201);
      const { project } = (await projRes.json()) as { project: ProjectRecord };

      const pngBuf = await sharp({
        create: { width: 16, height: 16, channels: 3, background: { r: 40, g: 120, b: 200 } },
      })
        .png()
        .toBuffer();

      const importRes = await fetch(`${server.baseUrl}/api/assets/import`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          projectId: project.id,
          imageBase64: `data:image/png;base64,${pngBuf.toString('base64')}`,
        }),
      });
      assert.equal(importRes.status, 201);
      const { asset: v1 } = (await importRes.json()) as { asset: { id: string; sha256: string } };

      const adj1Res = await fetch(`${server.baseUrl}/api/assets/${v1.id}/adjust`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ brightness: 1.15 }),
      });
      assert.equal(adj1Res.status, 201);
      const { asset: v2 } = (await adj1Res.json()) as { asset: { id: string } };

      const adj2Res = await fetch(`${server.baseUrl}/api/assets/${v2.id}/adjust`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ contrast: 1.2 }),
      });
      assert.equal(adj2Res.status, 201);
      const { asset: v3 } = (await adj2Res.json()) as { asset: { id: string } };

      const delRes = await fetch(`${server.baseUrl}/api/assets/${v2.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${server.token}` },
      });
      assert.equal(delRes.status, 200);
      const delJson = (await delRes.json()) as { deleted: boolean; assetId: string; reparentedChildren: number };
      assert.deepEqual(delJson, { deleted: true, assetId: v2.id, reparentedChildren: 1 });

      const missingFileRes = await fetch(`${server.baseUrl}/api/assets/${v2.id}/file`, {
        headers: { Authorization: `Bearer ${server.token}` },
      });
      assert.equal(missingFileRes.status, 404);

      const listRes = await fetch(`${server.baseUrl}/api/projects/${project.id}/assets`, {
        headers: { Authorization: `Bearer ${server.token}` },
      });
      assert.equal(listRes.status, 200);
      const listJson = (await listRes.json()) as {
        assets: Array<{ id: string; parentAssetId: string | null; sha256: string }>;
      };
      assert.equal(listJson.assets.length, 2);
      assert.equal(listJson.assets[0]?.id, v1.id);
      assert.equal(listJson.assets[0]?.sha256, v1.sha256);
      assert.equal(listJson.assets[1]?.id, v3.id);
      assert.equal(listJson.assets[1]?.parentAssetId, v1.id);

      const delMissing = await fetch(`${server.baseUrl}/api/assets/missing-asset-id`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${server.token}` },
      });
      assert.equal(delMissing.status, 404);
    } finally {
      await server.close();
      store.close();
    }
  });
});
