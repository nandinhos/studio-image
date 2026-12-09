import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  StudioError,
  isStudioError,
  validatePromptText,
  type IDeterministicProcessor,
  type IImageProviderAdapter,
  type ImageMimeType,
  type JobRecord,
  type RateLimitSummary,
} from '@nando/contracts';
import type { WorkspaceArtifactStore } from '@nando/core';
import { ProviderRegistry } from '../providers/provider-registry.js';
import type { SseEventBus } from './sse-event-bus.js';

export interface JobQueueManagerOptions {
  readonly store: WorkspaceArtifactStore;
  readonly processor: IDeterministicProcessor;
  readonly provider?: IImageProviderAdapter;
  readonly providerRegistry?: ProviderRegistry;
  readonly eventBus: SseEventBus;
  readonly concurrency?: number;
}

export interface EnqueueGenerateInput {
  readonly projectId: string;
  readonly prompt: string;
  readonly model?: string;
  readonly providerId?: string;
  readonly transparentBackground?: boolean;
}

export interface EnqueueEditInput {
  readonly projectId: string;
  readonly sourceAssetId: string;
  readonly prompt: string;
  readonly model?: string;
  readonly providerId?: string;
}

interface QueuedTask {
  readonly jobId: string;
  readonly model?: string;
  readonly providerId?: string;
  readonly transparentBackground?: boolean;
}

function mimeToExtension(mime: ImageMimeType): string {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/jpeg') return 'jpg';
  return 'webp';
}

/**
 * Gerencia fila de geração/edição com concorrência controlada, cancelamento,
 * seleção de provedor (automática ou explícita), persistência SQLite e emissão SSE.
 */
export class JobQueueManager {
  private readonly store: WorkspaceArtifactStore;
  private readonly processor: IDeterministicProcessor;
  private readonly registry: ProviderRegistry;
  private readonly eventBus: SseEventBus;
  private readonly concurrency: number;

  private readonly jobs = new Map<string, JobRecord>();
  private readonly queue: QueuedTask[] = [];
  private readonly runningControllers = new Map<string, AbortController>();
  private readonly runningPromises = new Set<Promise<void>>();
  private shuttingDown = false;
  private hydratePromise: Promise<void> | null = null;

  constructor(options: JobQueueManagerOptions) {
    this.store = options.store;
    this.processor = options.processor;
    this.eventBus = options.eventBus;
    this.concurrency = Math.max(1, options.concurrency ?? 1);

    if (options.providerRegistry !== undefined) {
      this.registry = options.providerRegistry;
    } else if (options.provider !== undefined) {
      const reg = new ProviderRegistry();
      reg.register({
        id: options.provider.providerId,
        displayName: options.provider.providerId,
        adapter: options.provider,
      });
      this.registry = reg;
    } else {
      throw new StudioError('PROVIDER_FAILURE', 'JobQueueManager requires provider or providerRegistry.');
    }
  }

  async hydrate(): Promise<void> {
    await this.ensureHydrated();
  }

  private async ensureHydrated(): Promise<void> {
    if (this.hydratePromise === null) {
      this.hydratePromise = (async () => {
        await this.store.markInterruptedJobsOnBoot();
        const persisted = await this.store.listJobs();
        for (const job of persisted) {
          if (!this.jobs.has(job.id)) {
            this.jobs.set(job.id, job);
          }
        }
      })();
    }
    await this.hydratePromise;
  }

  private persistJob(job: JobRecord, providerId: string | null = null): void {
    void this.store.saveJob(job, providerId).catch((err: unknown) => {
      const reason = err instanceof Error ? err.message : String(err);
      process.stderr.write(`[JobQueueManager] Failed to persist job ${job.id}: ${reason}\n`);
    });
  }

  private cleanupJobSandbox(jobId: string): void {
    const safeId = jobId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
    if (!safeId) return;
    try {
      const sandboxDir = this.store.resolveWorkspacePath(path.posix.join('.studio-sandbox', safeId));
      if (fs.existsSync(sandboxDir)) {
        fs.rmSync(sandboxDir, { recursive: true, force: true });
      }
    } catch {
      // ignora falha de cleanup para não mascarar resultado principal do job
    }
  }

  async enqueueGenerate(input: EnqueueGenerateInput): Promise<JobRecord> {
    await this.ensureHydrated();
    if (this.shuttingDown) {
      throw new StudioError('JOB_CANCELLED', 'JobQueueManager is shutting down.');
    }

    const project = await this.store.getProject(input.projectId);
    if (!project) {
      throw new StudioError('STORAGE_NOT_FOUND', `Project not found: ${input.projectId}`, {
        projectId: input.projectId,
      });
    }

    const prompt = validatePromptText(input.prompt);
    const now = new Date().toISOString();
    const job: JobRecord = {
      id: crypto.randomUUID(),
      projectId: project.id,
      kind: 'generate',
      status: 'queued',
      prompt,
      sourceAssetId: null,
      resultAssetId: null,
      errorCode: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    };

    this.jobs.set(job.id, job);
    await this.store.saveJob(job, input.providerId ?? null);
    this.queue.push({
      jobId: job.id,
      model: input.model,
      providerId: input.providerId,
      transparentBackground: input.transparentBackground,
    });
    this.scheduleDrain();
    return job;
  }

  async enqueueEdit(input: EnqueueEditInput): Promise<JobRecord> {
    await this.ensureHydrated();
    if (this.shuttingDown) {
      throw new StudioError('JOB_CANCELLED', 'JobQueueManager is shutting down.');
    }

    const project = await this.store.getProject(input.projectId);
    if (!project) {
      throw new StudioError('STORAGE_NOT_FOUND', `Project not found: ${input.projectId}`, {
        projectId: input.projectId,
      });
    }

    const sourceAsset = await this.store.getAsset(input.sourceAssetId);
    if (!sourceAsset) {
      throw new StudioError('STORAGE_NOT_FOUND', `Source asset not found: ${input.sourceAssetId}`, {
        sourceAssetId: input.sourceAssetId,
      });
    }
    if (sourceAsset.projectId !== project.id) {
      throw new StudioError('VALIDATION_ERROR', 'Source asset does not belong to the requested project.', {
        projectId: project.id,
        sourceAssetId: sourceAsset.id,
      });
    }

    const prompt = validatePromptText(input.prompt);
    const now = new Date().toISOString();
    const job: JobRecord = {
      id: crypto.randomUUID(),
      projectId: project.id,
      kind: 'edit',
      status: 'queued',
      prompt,
      sourceAssetId: sourceAsset.id,
      resultAssetId: null,
      errorCode: null,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    };

    this.jobs.set(job.id, job);
    await this.store.saveJob(job, input.providerId ?? null);
    this.queue.push({
      jobId: job.id,
      model: input.model,
      providerId: input.providerId,
    });
    this.scheduleDrain();
    return job;
  }

  getJob(jobId: string): JobRecord | null {
    return this.jobs.get(jobId) ?? null;
  }

  listJobs(projectId?: string): readonly JobRecord[] {
    const all = Array.from(this.jobs.values());
    const filtered = projectId !== undefined ? all.filter((j) => j.projectId === projectId) : all;
    return filtered.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  cancelJob(jobId: string): JobRecord {
    const existing = this.jobs.get(jobId);
    if (!existing) {
      throw new StudioError('STORAGE_NOT_FOUND', `Job not found: ${jobId}`, { jobId });
    }

    if (existing.status === 'completed' || existing.status === 'failed' || existing.status === 'cancelled') {
      return existing;
    }

    if (existing.status === 'queued') {
      const idx = this.queue.findIndex((item) => item.jobId === jobId);
      if (idx !== -1) {
        this.queue.splice(idx, 1);
      }
      const cancelled = this.updateJob(jobId, {
        status: 'cancelled',
        errorCode: 'JOB_CANCELLED',
        errorMessage: 'Job cancelled while queued.',
      });
      this.eventBus.emit({
        type: 'job.cancelled',
        jobId,
        timestamp: cancelled.updatedAt,
      });
      return cancelled;
    }

    const controller = this.runningControllers.get(jobId);
    if (controller) {
      controller.abort();
    }
    return this.jobs.get(jobId) ?? existing;
  }

  publishRateLimits(rateLimits: RateLimitSummary): void {
    this.eventBus.emit({
      type: 'account.rateLimits.updated',
      rateLimits,
      timestamp: new Date().toISOString(),
    });
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;

    while (this.queue.length > 0) {
      const queued = this.queue.shift();
      if (!queued) continue;
      const updated = this.updateJob(queued.jobId, {
        status: 'cancelled',
        errorCode: 'JOB_CANCELLED',
        errorMessage: 'Queue shut down.',
      });
      this.eventBus.emit({
        type: 'job.cancelled',
        jobId: queued.jobId,
        timestamp: updated.updatedAt,
      });
    }

    for (const controller of this.runningControllers.values()) {
      controller.abort();
    }

    if (this.runningPromises.size > 0) {
      await Promise.allSettled(Array.from(this.runningPromises));
    }
  }

  private scheduleDrain(): void {
    queueMicrotask(() => {
      this.drain();
    });
  }

  private drain(): void {
    if (this.shuttingDown) return;

    while (this.runningControllers.size < this.concurrency && this.queue.length > 0) {
      const next = this.queue.shift();
      if (!next) break;
      const job = this.jobs.get(next.jobId);
      if (!job || job.status !== 'queued') continue;

      const controller = new AbortController();
      this.runningControllers.set(next.jobId, controller);

      const promise = this.runTask(next, controller).finally(() => {
        this.runningControllers.delete(next.jobId);
        this.runningPromises.delete(promise);
        this.scheduleDrain();
      });
      this.runningPromises.add(promise);
    }
  }

  private async runTask(task: QueuedTask, controller: AbortController): Promise<void> {
    const startedJob = this.updateJob(task.jobId, { status: 'running' });
    this.eventBus.emit({
      type: 'job.started',
      jobId: startedJob.id,
      timestamp: startedJob.updatedAt,
    });

    try {
      const project = await this.store.getProject(startedJob.projectId);
      if (!project) {
        throw new StudioError('STORAGE_NOT_FOUND', `Project not found: ${startedJob.projectId}`);
      }

      const activeSetting = await this.store.getSetting<string>('activeProviderId');
      const requestedProviderId = task.providerId ?? activeSetting ?? 'auto';
      const adapter = await this.registry.resolve(requestedProviderId);

      const onProgress = (ev: { readonly phase: string; readonly message: string; readonly timestamp: string }) => {
        this.eventBus.emit({
          type: 'job.progress',
          jobId: startedJob.id,
          phase: ev.phase,
          message: ev.message,
          timestamp: ev.timestamp,
        });
      };

      const candidate =
        startedJob.kind === 'generate'
          ? await adapter.generate(
              {
                jobId: startedJob.id,
                prompt: startedJob.prompt,
                model: task.model,
                workspaceDir: this.store.rootDir,
                transparentBackground: task.transparentBackground,
              },
              onProgress,
              controller.signal,
            )
          : await (async () => {
              if (!startedJob.sourceAssetId) {
                throw new StudioError('VALIDATION_ERROR', 'Edit job missing sourceAssetId.');
              }
              const sourceAsset = await this.store.getAsset(startedJob.sourceAssetId);
              if (!sourceAsset) {
                throw new StudioError('STORAGE_NOT_FOUND', `Source asset not found: ${startedJob.sourceAssetId}`);
              }
              const sourceAbsPath = this.store.resolveWorkspacePath(sourceAsset.relPath);
              return adapter.edit(
                {
                  jobId: startedJob.id,
                  prompt: startedJob.prompt,
                  inputImagePath: sourceAbsPath,
                  model: task.model,
                  workspaceDir: this.store.rootDir,
                },
                onProgress,
                controller.signal,
              );
            })();

      const integrity = await this.processor.inspectImage(candidate.tempFilePath);
      const ext = mimeToExtension(integrity.mime);
      const relPath = path.posix.join(project.workspaceRelDir, 'derived', `${crypto.randomUUID()}.${ext}`);
      const destPath = this.store.resolveWorkspacePath(relPath);

      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      const tmpDest = path.join(path.dirname(destPath), `.tmp-job-${crypto.randomUUID()}`);
      try {
        fs.copyFileSync(candidate.tempFilePath, tmpDest);
        fs.renameSync(tmpDest, destPath);
      } catch (err: unknown) {
        if (fs.existsSync(tmpDest)) {
          fs.rmSync(tmpDest, { force: true });
        }
        throw err;
      }

      const savedAsset = await this.store.saveAsset({
        projectId: project.id,
        parentAssetId: startedJob.sourceAssetId,
        originKind: startedJob.kind === 'generate' ? 'ai_generated' : 'ai_edited',
        relPath,
        mime: integrity.mime,
        bytes: integrity.bytes,
        sha256: integrity.sha256,
        width: integrity.dimensions.width,
        height: integrity.dimensions.height,
        providerId: adapter.providerId,
        prompt: startedJob.prompt,
        revisedPrompt: candidate.revisedPrompt,
      });

      const completed = this.updateJob(
        startedJob.id,
        {
          status: 'completed',
          resultAssetId: savedAsset.id,
        },
        adapter.providerId,
      );
      this.eventBus.emit({
        type: 'job.completed',
        jobId: completed.id,
        asset: savedAsset,
        timestamp: completed.updatedAt,
      });
    } catch (err: unknown) {
      if (isStudioError(err) && err.code === 'JOB_CANCELLED') {
        const cancelled = this.updateJob(startedJob.id, {
          status: 'cancelled',
          errorCode: err.code,
          errorMessage: err.message,
        });
        this.eventBus.emit({
          type: 'job.cancelled',
          jobId: cancelled.id,
          timestamp: cancelled.updatedAt,
        });
        return;
      }

      const errorCode = isStudioError(err) ? err.code : 'PROVIDER_FAILURE';
      const errorMessage = err instanceof Error ? err.message : 'Unknown job failure';
      const failed = this.updateJob(startedJob.id, {
        status: 'failed',
        errorCode,
        errorMessage,
      });
      this.eventBus.emit({
        type: 'job.failed',
        jobId: failed.id,
        errorCode,
        message: errorMessage,
        timestamp: failed.updatedAt,
      });
    } finally {
      this.cleanupJobSandbox(startedJob.id);
    }
  }

  private updateJob(jobId: string, patch: Partial<JobRecord>, providerId: string | null = null): JobRecord {
    const current = this.jobs.get(jobId);
    if (!current) {
      throw new StudioError('STORAGE_NOT_FOUND', `Job not found: ${jobId}`);
    }
    const updated: JobRecord = {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.jobs.set(jobId, updated);
    this.persistJob(updated, providerId);
    return updated;
  }
}
