import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import sharp from 'sharp';
import {
  StudioError,
  type AccountStatus,
  type GeneratedArtifactCandidate,
  type IImageProviderAdapter,
  type ImageEditRequest,
  type ImageGenerationRequest,
  type ProviderCapabilities,
  type ProviderModelInfo,
  type ProviderProgressEvent,
  type StudioSseEvent,
} from '@nando/contracts';
import { SharpPipeline, WorkspaceArtifactStore } from '@nando/core';
import { JobQueueManager, SseEventBus } from '../index.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nando-queue-')));
  tempDirs.push(dir);
  return dir;
}

async function writeSamplePng(filePath: string): Promise<void> {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  await sharp({
    create: { width: 32, height: 32, channels: 4, background: { r: 20, g: 180, b: 90, alpha: 1 } },
  })
    .png()
    .toFile(filePath);
}

class MockProvider implements IImageProviderAdapter {
  readonly providerId = 'mock-provider';
  constructor(
    private readonly mode: 'happy' | 'slow' | 'fail',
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
    return { authenticated: true, authMode: 'chatgpt_individual', planType: 'plus', rateLimits: null };
  }

  async listModels(): Promise<readonly ProviderModelInfo[]> {
    return [];
  }

  async generate(
    request: ImageGenerationRequest,
    onProgress: (event: ProviderProgressEvent) => void,
    signal: AbortSignal,
  ): Promise<GeneratedArtifactCandidate> {
    return this.runMock(request.jobId, 'Revised generate prompt', onProgress, signal);
  }

  async edit(
    request: ImageEditRequest,
    onProgress: (event: ProviderProgressEvent) => void,
    signal: AbortSignal,
  ): Promise<GeneratedArtifactCandidate> {
    return this.runMock(request.jobId, 'Revised edit prompt', onProgress, signal);
  }

  private async runMock(
    jobId: string,
    revisedPrompt: string,
    onProgress: (event: ProviderProgressEvent) => void,
    signal: AbortSignal,
  ): Promise<GeneratedArtifactCandidate> {
    onProgress({
      jobId,
      phase: 'generating',
      message: 'Mock generating...',
      timestamp: new Date().toISOString(),
    });

    if (this.mode === 'fail') {
      throw new StudioError('PROVIDER_FAILURE', 'Simulated provider error');
    }

    if (this.mode === 'slow') {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 2_000);
        signal.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(new StudioError('JOB_CANCELLED', 'Cancelled in mock'));
          },
          { once: true },
        );
      });
    }

    const outPath = path.join(this.tempRoot, `${jobId}.png`);
    await writeSamplePng(outPath);
    return { tempFilePath: outPath, generationId: `gen-${jobId}`, revisedPrompt };
  }
}

function waitForJobTerminal(bus: SseEventBus, jobId: string): Promise<StudioSseEvent> {
  return new Promise((resolve) => {
    const unsub = bus.subscribe((ev) => {
      if (
        (ev.type === 'job.completed' || ev.type === 'job.failed' || ev.type === 'job.cancelled') &&
        ev.jobId === jobId
      ) {
        unsub();
        resolve(ev);
      }
    });
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('@nando/server: SseEventBus & JobQueueManager', () => {
  it('executes generate and edit sequentially, persists assets with parentAssetId, and emits SSE lifecycle', async () => {
    const dir = createTempDir();
    const store = new WorkspaceArtifactStore(dir);
    const processor = new SharpPipeline({ rootDir: dir });
    const bus = new SseEventBus();
    const provider = new MockProvider('happy', path.join(dir, 'provider-tmp'));
    const queue = new JobQueueManager({ store, processor, provider, eventBus: bus, concurrency: 1 });

    const observedTypes: string[] = [];
    const unsub = bus.subscribe((ev) => observedTypes.push(ev.type));

    try {
      const project = await store.createProject('Queue Test');

      const genJob = await queue.enqueueGenerate({ projectId: project.id, prompt: 'red square icon' });
      const genDone = await waitForJobTerminal(bus, genJob.id);
      assert.equal(genDone.type, 'job.completed');
      const genFinal = queue.getJob(genJob.id);
      assert.equal(genFinal?.status, 'completed');
      assert.ok(genFinal?.resultAssetId);

      const editJob = await queue.enqueueEdit({
        projectId: project.id,
        sourceAssetId: genFinal.resultAssetId,
        prompt: 'make it brighter',
      });
      const editDone = await waitForJobTerminal(bus, editJob.id);
      assert.equal(editDone.type, 'job.completed');
      const editFinal = queue.getJob(editJob.id);
      assert.ok(editFinal?.resultAssetId);

      const editedAsset = await store.getAsset(editFinal.resultAssetId);
      assert.equal(editedAsset?.parentAssetId, genFinal.resultAssetId);
      assert.equal(editedAsset?.originKind, 'ai_edited');
      assert.equal(editedAsset?.revisedPrompt, 'Revised edit prompt');

      assert.ok(observedTypes.includes('job.started'));
      assert.ok(observedTypes.includes('job.progress'));
      assert.ok(observedTypes.includes('job.completed'));
    } finally {
      unsub();
      await queue.shutdown();
      store.close();
    }
  });

  it('cancels both running and queued jobs and emits job.cancelled', async () => {
    const dir = createTempDir();
    const store = new WorkspaceArtifactStore(dir);
    const processor = new SharpPipeline({ rootDir: dir });
    const bus = new SseEventBus();
    const provider = new MockProvider('slow', path.join(dir, 'provider-tmp'));
    const queue = new JobQueueManager({ store, processor, provider, eventBus: bus, concurrency: 1 });

    try {
      const project = await store.createProject('Cancel Test');
      const j1 = await queue.enqueueGenerate({ projectId: project.id, prompt: 'slow job 1' });
      const j2 = await queue.enqueueGenerate({ projectId: project.id, prompt: 'queued job 2' });

      const j2Cancelled = queue.cancelJob(j2.id);
      assert.equal(j2Cancelled.status, 'cancelled');

      const j1Wait = waitForJobTerminal(bus, j1.id);
      await new Promise((r) => setTimeout(r, 40));
      queue.cancelJob(j1.id);
      const j1Done = await j1Wait;
      assert.equal(j1Done.type, 'job.cancelled');
    } finally {
      await queue.shutdown();
      store.close();
    }
  });

  it('emits job.failed when provider throws', async () => {
    const dir = createTempDir();
    const store = new WorkspaceArtifactStore(dir);
    const processor = new SharpPipeline({ rootDir: dir });
    const bus = new SseEventBus();
    const provider = new MockProvider('fail', path.join(dir, 'provider-tmp'));
    const queue = new JobQueueManager({ store, processor, provider, eventBus: bus });

    try {
      const project = await store.createProject('Fail Test');
      const job = await queue.enqueueGenerate({ projectId: project.id, prompt: 'will fail' });
      const done = await waitForJobTerminal(bus, job.id);
      assert.equal(done.type, 'job.failed');
      assert.equal(queue.getJob(job.id)?.status, 'failed');
      assert.equal(queue.getJob(job.id)?.errorCode, 'PROVIDER_FAILURE');
    } finally {
      await queue.shutdown();
      store.close();
    }
  });

  it('hydrates persisted jobs on boot, marks interrupted jobs as cancelled, and cleans job sandbox', async () => {
    const dir = createTempDir();
    const store = new WorkspaceArtifactStore(dir);
    const processor = new SharpPipeline({ rootDir: dir });
    const bus = new SseEventBus();
    const provider = new MockProvider('happy', path.join(dir, '.studio-sandbox'));

    try {
      const project = await store.createProject('Hydrate Test');
      const now = new Date().toISOString();
      await store.saveJob(
        {
          id: 'interrupted-job-1',
          projectId: project.id,
          kind: 'generate',
          status: 'running',
          prompt: 'unfinished job',
          sourceAssetId: null,
          resultAssetId: null,
          errorCode: null,
          errorMessage: null,
          createdAt: now,
          updatedAt: now,
        },
        'mock-provider',
      );

      const queue = new JobQueueManager({ store, processor, provider, eventBus: bus });
      await queue.hydrate();

      const recovered = queue.getJob('interrupted-job-1');
      assert.ok(recovered);
      assert.equal(recovered.status, 'cancelled');
      assert.equal(queue.listJobs(project.id).length, 1);

      const genJob = await queue.enqueueGenerate({ projectId: project.id, prompt: 'sandbox cleanup test' });
      const jobSandbox = path.join(dir, '.studio-sandbox', genJob.id);
      fs.mkdirSync(jobSandbox, { recursive: true });
      fs.writeFileSync(path.join(jobSandbox, 'temp.bin'), 'temp');

      const done = await waitForJobTerminal(bus, genJob.id);
      assert.equal(done.type, 'job.completed');
      assert.equal(fs.existsSync(jobSandbox), false);

      await queue.shutdown();
    } finally {
      store.close();
    }
  });
});
