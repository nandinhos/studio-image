import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import sharp from 'sharp';
import {
  StudioError,
  type AccountStatus,
  type AssetRecord,
  type GeneratedArtifactCandidate,
  type IImageProviderAdapter,
  type ImageEditRequest,
  type ImageGenerationRequest,
  type JobRecord,
  type ProjectRecord,
  type ProviderCapabilities,
  type ProviderModelInfo,
  type ProviderProgressEvent,
} from '@nando/contracts';
import { SharpPipeline, WorkspaceArtifactStore, sha256File } from '@nando/core';
import { createStudioServer, parseCliArgs } from '../index.js';

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  return dir;
}

async function createSamplePngBuffer(width = 64, height = 48): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 4, background: { r: 60, g: 130, b: 240, alpha: 1 } },
  })
    .png()
    .toBuffer();
}

class E2eMockProvider implements IImageProviderAdapter {
  readonly providerId = 'mock-codex-e2e';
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
    return {
      authenticated: true,
      authMode: 'chatgpt_individual',
      planType: 'plus',
      rateLimits: {
        ordinaryUsageAllowed: true,
        primary: { usedPercent: 5, windowDurationMins: 300, resetsAtEpochSec: 1796337356 },
        secondary: { usedPercent: 2, windowDurationMins: 10080, resetsAtEpochSec: 1796902959 },
        hasPaidCredits: false,
      },
    };
  }

  async listModels(): Promise<readonly ProviderModelInfo[]> {
    return [
      { id: 'gpt-6.2-sol', displayName: 'GPT-6.2-Sol', isDefault: true, inputModalities: ['text', 'image'] },
    ];
  }

  async generate(
    request: ImageGenerationRequest,
    onProgress: (event: ProviderProgressEvent) => void,
    signal: AbortSignal,
  ): Promise<GeneratedArtifactCandidate> {
    return this.produce(request.jobId, 'Generated E2E', false, onProgress, signal);
  }

  async edit(
    request: ImageEditRequest,
    onProgress: (event: ProviderProgressEvent) => void,
    signal: AbortSignal,
  ): Promise<GeneratedArtifactCandidate> {
    const slow = request.prompt.includes('SLOW_FOR_CANCEL');
    return this.produce(request.jobId, 'Edited E2E', slow, onProgress, signal);
  }

  private async produce(
    jobId: string,
    revisedPrompt: string,
    slow: boolean,
    onProgress: (event: ProviderProgressEvent) => void,
    signal: AbortSignal,
  ): Promise<GeneratedArtifactCandidate> {
    onProgress({
      jobId,
      phase: 'generating',
      message: 'Generating in E2E mock...',
      timestamp: new Date().toISOString(),
    });

    if (slow) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 3_000);
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(new StudioError('JOB_CANCELLED', 'Cancelled E2E slow job'));
          },
          { once: true },
        );
      });
    }

    fs.mkdirSync(this.tempRoot, { recursive: true });
    const outFile = path.join(this.tempRoot, `${jobId}.png`);
    fs.writeFileSync(outFile, await createSamplePngBuffer(80, 80));
    return { tempFilePath: outFile, generationId: `gen-${jobId}`, revisedPrompt };
  }
}

async function readSseEventsUntil(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  predicate: (events: Array<{ event: string; data: unknown }>) => boolean,
  timeoutMs = 5_000,
): Promise<Array<{ event: string; data: unknown }>> {
  const decoder = new TextDecoder();
  const collected: Array<{ event: string; data: unknown }> = [];
  let buffer = '';
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (predicate(collected)) return collected;
    const chunkPromise = reader.read();
    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error('SSE read timeout')), Math.max(50, deadline - Date.now())),
    );
    const { value, done } = await Promise.race([chunkPromise, timeoutPromise]);
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIdx = buffer.indexOf('\n\n');
    while (sepIdx !== -1) {
      const frame = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + 2);
      const lines = frame.split('\n');
      let eventName = 'message';
      let dataLine = '';
      for (const line of lines) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
      }
      if (dataLine.length > 0) {
        collected.push({ event: eventName, data: JSON.parse(dataLine) });
      }
      sepIdx = buffer.indexOf('\n\n');
    }
  }

  return collected;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('@nando/server: E2E HTTP, Sharp, Jobs & SSE', () => {
  it('parses CLI flags cleanly', () => {
    const parsed = parseCliArgs([
      '--workspace',
      '/tmp/my-ws',
      '--port',
      '4567',
      '--web-dist',
      '/tmp/web-dist',
      '--no-open',
      '--codex-bin',
      '/usr/local/bin/codex',
    ]);
    assert.equal(parsed.workspaceDir, path.resolve('/tmp/my-ws'));
    assert.equal(parsed.port, 4567);
    assert.equal(parsed.webDistDir, path.resolve('/tmp/web-dist'));
    assert.equal(parsed.noOpen, true);
    assert.equal(parsed.sidecar, false);
    assert.equal(parsed.codexBin, '/usr/local/bin/codex');

    const sidecarParsed = parseCliArgs(['--sidecar']);
    assert.equal(sidecarParsed.sidecar, true);
    assert.equal(sidecarParsed.noOpen, true);
  });

  it('runs full HTTP + Sharp + SSE + JobQueue + security E2E lifecycle', async () => {
    const workspaceDir = createTempDir('nando-e2e-ws-');
    const exportDir = createTempDir('nando-e2e-exp-');
    const webDistDir = createTempDir('nando-e2e-web-');
    fs.writeFileSync(path.join(webDistDir, 'index.html'), '<!doctype html><html><body>Studio</body></html>');

    const store = new WorkspaceArtifactStore(workspaceDir);
    const processor = new SharpPipeline({ rootDir: workspaceDir });
    const provider = new E2eMockProvider(path.join(workspaceDir, '.provider-tmp'));

    const server = await createStudioServer({
      store,
      processor,
      provider,
      allowedExportRootDir: exportDir,
      webDistDir,
    });

    const authHeaders = {
      Authorization: `Bearer ${server.token}`,
      'Content-Type': 'application/json',
    };

    try {
      // 1. Negative security checks
      const unauthProjects = await fetch(`${server.baseUrl}/api/projects`);
      assert.equal(unauthProjects.status, 401);

      const queryTokenOnRest = await fetch(`${server.baseUrl}/api/projects?token=${server.token}`);
      assert.equal(queryTokenOnRest.status, 401);

      // 2. Static UI works on loopback
      const uiRes = await fetch(`${server.baseUrl}/`);
      assert.equal(uiRes.status, 200);
      assert.ok((await uiRes.text()).includes('Studio'));

      // 3. Account status without PII
      const accRes = await fetch(`${server.baseUrl}/api/account/status`, { headers: authHeaders });
      assert.equal(accRes.status, 200);
      const accText = await accRes.text();
      assert.equal(accText.includes('@'), false);
      assert.equal(accText.includes('chatgpt_individual'), true);

      // 4. Create project
      const projRes = await fetch(`${server.baseUrl}/api/projects`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ name: 'E2E Studio Project' }),
      });
      assert.equal(projRes.status, 201);
      const { project } = (await projRes.json()) as { project: ProjectRecord };

      // 5. Reject spoofed MIME import
      const badImport = await fetch(`${server.baseUrl}/api/assets/import`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          projectId: project.id,
          imageBase64: Buffer.from('not-an-image').toString('base64'),
        }),
      });
      assert.equal(badImport.status, 400);

      // 6. Import valid PNG via base64
      const pngBuffer = await createSamplePngBuffer(64, 48);
      const importRes = await fetch(`${server.baseUrl}/api/assets/import`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          projectId: project.id,
          imageBase64: pngBuffer.toString('base64'),
        }),
      });
      assert.equal(importRes.status, 201);
      const { asset: rootAsset } = (await importRes.json()) as { asset: AssetRecord };
      assert.equal(rootAsset.width, 64);
      assert.equal(rootAsset.height, 48);

      // 7. Fetch asset bytes
      const fileRes = await fetch(`${server.baseUrl}/api/assets/${rootAsset.id}/file`, {
        headers: { Authorization: `Bearer ${server.token}` },
      });
      assert.equal(fileRes.status, 200);
      assert.equal(fileRes.headers.get('content-type'), 'image/png');
      assert.equal(Buffer.from(await fileRes.arrayBuffer()).length, pngBuffer.length);

      // 8. Deterministic Sharp adjustment preserving original SHA-256
      const rootAbs = store.resolveWorkspacePath(rootAsset.relPath);
      const rootBefore = sha256File(rootAbs);

      const adjRes = await fetch(`${server.baseUrl}/api/assets/${rootAsset.id}/adjust`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ brightness: 1.2, rotate: 90, outputFormat: 'webp' }),
      });
      assert.equal(adjRes.status, 201);
      const { asset: adjustedAsset } = (await adjRes.json()) as { asset: AssetRecord };
      assert.equal(adjustedAsset.parentAssetId, rootAsset.id);
      assert.equal(adjustedAsset.mime, 'image/webp');
      assert.equal(sha256File(rootAbs).sha256, rootBefore.sha256);

      // 9. History + lineage check
      const histRes = await fetch(
        `${server.baseUrl}/api/projects/${project.id}/assets?focusAssetId=${adjustedAsset.id}`,
        { headers: authHeaders },
      );
      assert.equal(histRes.status, 200);
      const histJson = (await histRes.json()) as { assets: AssetRecord[]; lineage: AssetRecord[] };
      assert.equal(histJson.assets.length, 2);
      assert.deepEqual(
        histJson.lineage.map((a) => a.id),
        [rootAsset.id, adjustedAsset.id],
      );

      // 10. Export traversal blocked (403) & valid export (200)
      const badExport = await fetch(`${server.baseUrl}/api/assets/${adjustedAsset.id}/export`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ destinationPath: '../escape.webp' }),
      });
      assert.equal(badExport.status, 403);

      const okExport = await fetch(`${server.baseUrl}/api/assets/${adjustedAsset.id}/export`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ destinationPath: 'out/final.webp' }),
      });
      assert.equal(okExport.status, 200);
      assert.equal(sha256File(path.join(exportDir, 'out', 'final.webp')).sha256, adjustedAsset.sha256);

      // 11. SSE streaming + async generate + slow edit cancel
      const sseController = new AbortController();
      const sseRes = await fetch(`${server.baseUrl}/api/events?token=${server.token}`, {
        signal: sseController.signal,
      });
      assert.equal(sseRes.status, 200);
      assert.ok(sseRes.body);
      const reader = sseRes.body.getReader();

      try {
        const genRes = await fetch(`${server.baseUrl}/api/jobs/generate`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({ projectId: project.id, prompt: 'minimalist coffee cup' }),
        });
        assert.equal(genRes.status, 202);
        const { job: genJob } = (await genRes.json()) as { job: JobRecord };

        const genEvents = await readSseEventsUntil(reader, (evs) =>
          evs.some((e) => e.event === 'job.completed' && (e.data as { jobId?: string }).jobId === genJob.id),
        );
        assert.ok(genEvents.some((e) => e.event === 'job.started'));
        assert.ok(genEvents.some((e) => e.event === 'job.progress'));
        assert.ok(genEvents.some((e) => e.event === 'job.completed'));

        const editRes = await fetch(`${server.baseUrl}/api/jobs/edit`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({
            projectId: project.id,
            sourceAssetId: rootAsset.id,
            prompt: 'SLOW_FOR_CANCEL background edit',
          }),
        });
        assert.equal(editRes.status, 202);
        const { job: slowJob } = (await editRes.json()) as { job: JobRecord };

        await new Promise((r) => setTimeout(r, 50));
        const cancelRes = await fetch(`${server.baseUrl}/api/jobs/${slowJob.id}/cancel`, {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify({}),
        });
        assert.equal(cancelRes.status, 200);

        const cancelEvents = await readSseEventsUntil(reader, (evs) =>
          evs.some((e) => e.event === 'job.cancelled' && (e.data as { jobId?: string }).jobId === slowJob.id),
        );
        assert.ok(cancelEvents.some((e) => e.event === 'job.cancelled'));
      } finally {
        sseController.abort();
        await reader.cancel().catch(() => {});
      }
    } finally {
      await server.close();
      store.close();
    }
  });
});
