import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import type {
  AccountStatus,
  GeneratedArtifactCandidate,
  IImageProviderAdapter,
  ImageEditRequest,
  ImageGenerationRequest,
  ProviderCapabilities,
  ProviderModelInfo,
  ProviderProgressEvent,
} from '@nando/contracts';
import { SharpPipeline, WorkspaceArtifactStore, sha256File } from '@nando/core';
import { WebHttpTransport } from '@nando/web';
import { createStudioServer } from '../index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../../../..');
const WEB_DIST_DIR = path.join(REPO_ROOT, 'apps', 'web', 'dist');

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

class SmokeMockProvider implements IImageProviderAdapter {
  readonly providerId = 'smoke-mock';
  constructor(private readonly tempRoot: string) {}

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
    return { authenticated: true, authMode: 'chatgpt_individual', planType: 'plus', rateLimits: null };
  }

  async listModels(): Promise<readonly ProviderModelInfo[]> {
    return [{ id: 'gpt-6.2-sol', displayName: 'GPT-6.2-Sol', isDefault: true, inputModalities: ['text', 'image'] }];
  }

  async generate(
    request: ImageGenerationRequest,
    onProgress: (event: ProviderProgressEvent) => void,
    _signal: AbortSignal,
  ): Promise<GeneratedArtifactCandidate> {
    return this.makePng(request.jobId, onProgress);
  }

  async edit(
    request: ImageEditRequest,
    onProgress: (event: ProviderProgressEvent) => void,
    _signal: AbortSignal,
  ): Promise<GeneratedArtifactCandidate> {
    return this.makePng(request.jobId, onProgress);
  }

  private async makePng(
    jobId: string,
    onProgress: (event: ProviderProgressEvent) => void,
  ): Promise<GeneratedArtifactCandidate> {
    onProgress({
      jobId,
      phase: 'generating',
      message: 'Smoke generating...',
      timestamp: new Date().toISOString(),
    });
    fs.mkdirSync(this.tempRoot, { recursive: true });
    const out = path.join(this.tempRoot, `${jobId}.png`);
    await sharp({
      create: { width: 48, height: 48, channels: 4, background: { r: 40, g: 160, b: 120, alpha: 1 } },
    })
      .png()
      .toFile(out);
    return { tempFilePath: out, generationId: `smoke-${jobId}`, revisedPrompt: 'Smoke revised prompt' };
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

describe('@nando/server: MVP Smoke E2E (Web Bundle + Server + WebHttpTransport + Sharp)', () => {
  it('serves built React bundle and completes full Import -> Sharp -> Export -> Generate flow', async () => {
    assert.equal(fs.existsSync(path.join(WEB_DIST_DIR, 'index.html')), true, 'apps/web/dist/index.html must exist');

    const workspaceDir = createTempDir('nando-mvp-ws-');
    const exportDir = createTempDir('nando-mvp-exp-');
    const store = new WorkspaceArtifactStore(workspaceDir);
    const processor = new SharpPipeline({ rootDir: workspaceDir });
    const provider = new SmokeMockProvider(path.join(workspaceDir, '.provider-tmp'));

    const server = await createStudioServer({
      store,
      processor,
      provider,
      allowedExportRootDir: exportDir,
      webDistDir: WEB_DIST_DIR,
    });

    try {
      // 1. Verify HTML and bundled JS/CSS assets are served on 127.0.0.1
      const indexRes = await fetch(`${server.baseUrl}/`);
      assert.equal(indexRes.status, 200);
      assert.equal(indexRes.headers.get('referrer-policy'), 'no-referrer');
      const html = await indexRes.text();
      assert.ok(html.includes('Nando Image Studio'));

      const scriptMatch = html.match(/src="(\/assets\/[^"]+\.js)"/);
      assert.ok(scriptMatch?.[1], 'Expected Vite JS bundle reference in index.html');
      const jsRes = await fetch(`${server.baseUrl}${scriptMatch[1]}`);
      assert.equal(jsRes.status, 200);
      assert.ok((jsRes.headers.get('content-type') ?? '').includes('javascript'));

      // 2. Exercise WebHttpTransport end-to-end against live Fastify server
      const transport = new WebHttpTransport({
        baseUrl: server.baseUrl,
        token: server.token,
      });

      const overview = await transport.getAccountOverview();
      assert.equal(overview.account.authMode, 'chatgpt_individual');
      assert.equal(overview.models.length, 1);

      const project = await transport.createProject('MVP Smoke');
      const samplePng = await sharp({
        create: { width: 40, height: 30, channels: 4, background: { r: 200, g: 80, b: 40, alpha: 1 } },
      })
        .png()
        .toBuffer();

      const imported = await transport.importAssetBase64(project.id, samplePng.toString('base64'));
      const rootAbs = store.resolveWorkspacePath(imported.relPath);
      const rootBefore = sha256File(rootAbs);

      const adjusted = await transport.applyAdjustments(imported.id, {
        brightness: 1.25,
        contrast: 1.1,
        outputFormat: 'png',
      });
      assert.equal(adjusted.parentAssetId, imported.id);
      assert.equal(sha256File(rootAbs).sha256, rootBefore.sha256);

      const history = await transport.getProjectHistory(project.id, adjusted.id);
      assert.equal(history.assets.length, 2);
      assert.deepEqual(
        history.lineage.map((a) => a.id),
        [imported.id, adjusted.id],
      );

      const exported = await transport.exportAsset(adjusted.id, 'mvp-final.png', true);
      assert.equal(sha256File(exported.export.exportedPath).sha256, adjusted.sha256);

      const job = await transport.enqueueGenerate({ projectId: project.id, prompt: 'smoke test icon' });
      assert.ok(job.id);
    } finally {
      await server.close();
      store.close();
    }
  });
});
