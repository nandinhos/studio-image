import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import {
  StudioError,
  type DeterministicAdjustmentParams,
  type IDeterministicProcessor,
  type PhotographicParams,
  type PreservationProtocol,
  type PromptCompositionInput,
  type StudioCommandId,
} from '@nando/contracts';
import {
  ApplyAdjustmentsUseCase,
  BUILTIN_SMART_PRESETS,
  ExportAssetUseCase,
  ImportAssetUseCase,
  ListHistoryUseCase,
  STUDIO_COMMANDS,
  STUDIO_GROUPS,
  composeTechnicalPrompt,
  createDefaultPromptInput,
  detectImageMimeFromFile,
  getBuiltinPresetById,
  resolveConfinedPath,
  type WorkspaceArtifactStore,
} from '@nando/core';
import type { JobQueueManager, SseEventBus } from '../jobs/index.js';
import type { ProviderRegistry } from '../providers/provider-registry.js';

export interface ApiRoutesDependencies {
  readonly store: WorkspaceArtifactStore;
  readonly processor: IDeterministicProcessor;
  readonly providerRegistry: ProviderRegistry;
  readonly jobQueue: JobQueueManager;
  readonly eventBus: SseEventBus;
  readonly allowedImportRootDir?: string;
  readonly allowedExportRootDir?: string;
}

const MAX_IMPORT_BYTES = 25 * 1024 * 1024;
const SENSITIVE_SETTING_KEY_PATTERN = /(api[_-]?key|token|secret|password)/i;

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new StudioError('VALIDATION_ERROR', 'Request body must be a JSON object.');
  }
  return value as Record<string, unknown>;
}

function readRequiredString(obj: Record<string, unknown>, key: string): string {
  const val = obj[key];
  if (typeof val !== 'string' || val.trim().length === 0) {
    throw new StudioError('VALIDATION_ERROR', `Missing or invalid required string field "${key}".`);
  }
  return val;
}

function readOptionalString(obj: Record<string, unknown>, key: string): string | undefined {
  const val = obj[key];
  if (val === undefined || val === null) return undefined;
  if (typeof val !== 'string') {
    throw new StudioError('VALIDATION_ERROR', `Field "${key}" must be a string.`);
  }
  return val;
}

function readOptionalBoolean(obj: Record<string, unknown>, key: string): boolean | undefined {
  const val = obj[key];
  if (val === undefined || val === null) return undefined;
  if (typeof val !== 'boolean') {
    throw new StudioError('VALIDATION_ERROR', `Field "${key}" must be a boolean.`);
  }
  return val;
}

function decodeBase64Payload(raw: string): Buffer {
  const commaIdx = raw.indexOf(',');
  const base64Part = raw.startsWith('data:') && commaIdx !== -1 ? raw.slice(commaIdx + 1) : raw;
  const buf = Buffer.from(base64Part.trim(), 'base64');
  if (buf.length === 0) {
    throw new StudioError('VALIDATION_ERROR', 'Decoded imageBase64 payload is empty.');
  }
  if (buf.length > MAX_IMPORT_BYTES) {
    throw new StudioError('VALIDATION_ERROR', `Image exceeds maximum allowed size (${MAX_IMPORT_BYTES} bytes).`);
  }
  return buf;
}

export function registerApiRoutes(app: FastifyInstance, deps: ApiRoutesDependencies): void {
  const importUc = new ImportAssetUseCase(deps.store, deps.processor);
  const adjustUc = new ApplyAdjustmentsUseCase(deps.store, deps.processor);
  const historyUc = new ListHistoryUseCase(deps.store);
  const exportUc = new ExportAssetUseCase(deps.store);

  const activeSseClosers = new Set<() => void>();

  app.addHook('onClose', async () => {
    for (const closeSse of activeSseClosers) {
      closeSse();
    }
    activeSseClosers.clear();
  });

  app.get('/api/account/status', async () => {
    const activeSetting = await deps.store.getSetting<string>('activeProviderId');
    const adapter = await deps.providerRegistry.resolve(activeSetting ?? 'auto');
    const [capabilities, account, models] = await Promise.all([
      adapter.getCapabilities(),
      adapter.getAccountStatus(),
      adapter.listModels(),
    ]);
    return { capabilities, account, models };
  });

  app.get('/api/providers', async () => {
    const [providers, activeProviderId] = await Promise.all([
      deps.providerRegistry.listSummaries(),
      deps.store.getSetting<string>('activeProviderId'),
    ]);
    return {
      providers,
      activeProviderId: activeProviderId ?? 'auto',
    };
  });

  app.post('/api/providers/:id/auth/start', async (request) => {
    const params = asRecord(request.params);
    const providerId = readRequiredString(params, 'id');
    const entry = deps.providerRegistry.get(providerId);
    if (!entry) {
      throw new StudioError('STORAGE_NOT_FOUND', `Provider not found: ${providerId}`, { providerId });
    }
    if (!entry.adapter.startAuth) {
      throw new StudioError(
        'CAPABILITY_UNSUPPORTED',
        `Provider "${providerId}" does not support authentication actions.`,
      );
    }

    const rawBody =
      request.body !== undefined && request.body !== null ? asRecord(request.body) : {};
    const apiKey = readOptionalString(rawBody, 'apiKey');
    const auth = await entry.adapter.startAuth(apiKey !== undefined ? { apiKey } : undefined);

    deps.eventBus.emit({
      type: 'provider.auth.updated',
      providerId: auth.providerId,
      installed: auth.installed,
      account: auth.account,
      timestamp: new Date().toISOString(),
    });

    return { auth };
  });

  app.post('/api/providers/:id/auth/logout', async (request) => {
    const params = asRecord(request.params);
    const providerId = readRequiredString(params, 'id');
    const entry = deps.providerRegistry.get(providerId);
    if (!entry) {
      throw new StudioError('STORAGE_NOT_FOUND', `Provider not found: ${providerId}`, { providerId });
    }
    if (!entry.adapter.logout) {
      throw new StudioError(
        'CAPABILITY_UNSUPPORTED',
        `Provider "${providerId}" does not support logout actions.`,
      );
    }

    const auth = await entry.adapter.logout();

    deps.eventBus.emit({
      type: 'provider.auth.updated',
      providerId: auth.providerId,
      installed: auth.installed,
      account: auth.account,
      timestamp: new Date().toISOString(),
    });

    return { auth };
  });

  app.get('/api/prompt/catalog', async () => {
    return {
      studios: STUDIO_GROUPS,
      commands: STUDIO_COMMANDS,
      defaults: createDefaultPromptInput('edit'),
    };
  });

  app.post('/api/prompt/compose', async (request) => {
    const body = asRecord(request.body);
    const defaults = createDefaultPromptInput(body.mode === 'generate' ? 'generate' : 'edit');
    const commands = Array.isArray(body.commands) ? (body.commands as StudioCommandId[]) : defaults.commands;
    const photographic =
      typeof body.photographic === 'object' && body.photographic !== null
        ? { ...defaults.photographic, ...(body.photographic as Partial<PhotographicParams>) }
        : defaults.photographic;
    const preservation =
      typeof body.preservation === 'object' && body.preservation !== null
        ? { ...defaults.preservation, ...(body.preservation as Partial<PreservationProtocol>) }
        : defaults.preservation;

    const input: PromptCompositionInput = {
      mode: defaults.mode,
      commands,
      photographic,
      preservation,
      artisticDirection: readOptionalString(body, 'artisticDirection') ?? '',
      commandOverrides:
        typeof body.commandOverrides === 'object' && body.commandOverrides !== null
          ? (body.commandOverrides as PromptCompositionInput['commandOverrides'])
          : undefined,
    };

    return composeTechnicalPrompt(input);
  });

  app.get('/api/presets', async () => {
    const custom = await deps.store.listCustomPresets();
    return {
      presets: [...BUILTIN_SMART_PRESETS, ...custom],
    };
  });

  app.post('/api/presets', async (request, reply) => {
    const body = asRecord(request.body);
    const name = readRequiredString(body, 'name');
    const description = readOptionalString(body, 'description');
    const commands = Array.isArray(body.commands) ? (body.commands as StudioCommandId[]) : [];
    const photographic =
      typeof body.photographic === 'object' && body.photographic !== null
        ? (body.photographic as Partial<PhotographicParams>)
        : {};
    const preservation =
      typeof body.preservation === 'object' && body.preservation !== null
        ? (body.preservation as Partial<PreservationProtocol>)
        : {};
    const artisticDirection = readOptionalString(body, 'artisticDirection') ?? '';

    const preset = await deps.store.saveCustomPreset({
      name,
      description,
      commands,
      photographic,
      preservation,
      artisticDirection,
    });
    return reply.code(201).send({ preset });
  });

  app.delete('/api/presets/:id', async (request) => {
    const params = asRecord(request.params);
    const presetId = readRequiredString(params, 'id');
    if (getBuiltinPresetById(presetId)) {
      throw new StudioError('VALIDATION_ERROR', `Built-in preset "${presetId}" cannot be deleted.`);
    }
    const deleted = await deps.store.deleteCustomPreset(presetId);
    if (!deleted) {
      throw new StudioError('STORAGE_NOT_FOUND', `Preset not found: ${presetId}`, { presetId });
    }
    return { deleted: true };
  });

  app.get('/api/settings', async () => {
    const settings = await deps.store.getAllSettings();
    return { settings };
  });

  app.put('/api/settings', async (request) => {
    const body = asRecord(request.body);
    const entries = Object.entries(body);
    for (const [key] of entries) {
      if (SENSITIVE_SETTING_KEY_PATTERN.test(key)) {
        throw new StudioError(
          'VALIDATION_ERROR',
          `Sensitive setting key "${key}" is forbidden in /api/settings.`,
        );
      }
    }
    for (const [key, value] of entries) {
      await deps.store.setSetting(key, value);
    }
    const settings = await deps.store.getAllSettings();
    return { settings };
  });

  app.get('/api/projects', async () => {
    const projects = await deps.store.listProjects();
    return { projects };
  });

  app.post('/api/projects', async (request, reply) => {
    const body = asRecord(request.body);
    const name = readRequiredString(body, 'name');
    const project = await deps.store.createProject(name);
    return reply.code(201).send({ project });
  });

  app.get('/api/projects/:id/assets', async (request) => {
    const params = asRecord(request.params);
    const query = (request.query as Record<string, unknown> | undefined) ?? {};
    const projectId = readRequiredString(params, 'id');
    const focusAssetId = readOptionalString(query, 'focusAssetId');
    return historyUc.execute({ projectId, focusAssetId });
  });

  app.post('/api/assets/import', async (request, reply) => {
    const body = asRecord(request.body);
    const projectId = readRequiredString(body, 'projectId');
    const sourcePath = readOptionalString(body, 'sourcePath');
    const imageBase64 = readOptionalString(body, 'imageBase64');

    if (sourcePath !== undefined) {
      const asset = await importUc.execute({
        projectId,
        sourcePath,
        allowedSourceRootDir: deps.allowedImportRootDir ?? deps.store.rootDir,
      });
      return reply.code(201).send({ asset });
    }

    if (imageBase64 !== undefined) {
      const buf = decodeBase64Payload(imageBase64);
      const sandboxDir = resolveConfinedPath(deps.store.rootDir, '.studio-sandbox');
      fs.mkdirSync(sandboxDir, { recursive: true });
      const tmpUpload = path.join(sandboxDir, `upload-${crypto.randomUUID()}.bin`);
      fs.writeFileSync(tmpUpload, buf);
      try {
        const asset = await importUc.execute({
          projectId,
          sourcePath: tmpUpload,
          allowedSourceRootDir: sandboxDir,
        });
        return reply.code(201).send({ asset });
      } finally {
        if (fs.existsSync(tmpUpload)) {
          fs.rmSync(tmpUpload, { force: true });
        }
      }
    }

    throw new StudioError('VALIDATION_ERROR', 'Provide either "sourcePath" or "imageBase64" to import an asset.');
  });

  app.get('/api/assets/:id/file', async (request, reply) => {
    const params = asRecord(request.params);
    const assetId = readRequiredString(params, 'id');
    const asset = await deps.store.getAsset(assetId);
    if (!asset) {
      throw new StudioError('STORAGE_NOT_FOUND', `Asset not found: ${assetId}`, { assetId });
    }

    const safePath = deps.store.resolveWorkspacePath(asset.relPath);
    const mime = detectImageMimeFromFile(safePath);
    if (!mime) {
      throw new StudioError('SECURITY_INVALID_MIME', `Stored asset failed MIME verification: ${asset.id}`);
    }

    const bytes = fs.readFileSync(safePath);
    reply.header('Content-Type', mime);
    reply.header('Cache-Control', 'no-store');
    return reply.send(bytes);
  });

  app.delete('/api/assets/:id', async (request) => {
    const params = asRecord(request.params);
    const assetId = readRequiredString(params, 'id');
    const result = await deps.store.deleteAsset(assetId);
    return {
      deleted: result.deleted,
      assetId: result.assetId,
      reparentedChildren: result.reparentedChildren,
    };
  });

  app.post('/api/assets/:id/adjust', async (request, reply) => {
    const params = asRecord(request.params);
    const assetId = readRequiredString(params, 'id');
    const body = asRecord(request.body) as DeterministicAdjustmentParams;
    const asset = await adjustUc.execute({ assetId, params: body });
    return reply.code(201).send({ asset });
  });

  app.post('/api/assets/:id/export', async (request) => {
    const params = asRecord(request.params);
    const body = asRecord(request.body);
    const assetId = readRequiredString(params, 'id');
    const destinationPath = readRequiredString(body, 'destinationPath');
    const overwrite = readOptionalBoolean(body, 'overwrite');

    const asset = await deps.store.getAsset(assetId);
    if (!asset) {
      throw new StudioError('STORAGE_NOT_FOUND', `Asset not found: ${assetId}`, { assetId });
    }
    const project = await deps.store.getProject(asset.projectId);
    if (!project) {
      throw new StudioError('STORAGE_NOT_FOUND', `Project not found: ${asset.projectId}`);
    }

    const defaultExportRoot = deps.store.resolveWorkspacePath(path.posix.join(project.workspaceRelDir, 'exports'));
    const exportRoot = deps.allowedExportRootDir ?? defaultExportRoot;

    const result = await exportUc.execute({
      assetId,
      destinationPath,
      allowedExportRootDir: exportRoot,
      overwrite,
    });
    return { export: result };
  });

  app.post('/api/jobs/generate', async (request, reply) => {
    const body = asRecord(request.body);
    const projectId = readRequiredString(body, 'projectId');
    const prompt = readRequiredString(body, 'prompt');
    const model = readOptionalString(body, 'model');
    const providerId = readOptionalString(body, 'providerId');
    const transparentBackground = readOptionalBoolean(body, 'transparentBackground');

    const job = await deps.jobQueue.enqueueGenerate({
      projectId,
      prompt,
      model,
      providerId,
      transparentBackground,
    });
    return reply.code(202).send({ job });
  });

  app.post('/api/jobs/edit', async (request, reply) => {
    const body = asRecord(request.body);
    const projectId = readRequiredString(body, 'projectId');
    const sourceAssetId = readRequiredString(body, 'sourceAssetId');
    const prompt = readRequiredString(body, 'prompt');
    const model = readOptionalString(body, 'model');
    const providerId = readOptionalString(body, 'providerId');

    const job = await deps.jobQueue.enqueueEdit({
      projectId,
      sourceAssetId,
      prompt,
      model,
      providerId,
    });
    return reply.code(202).send({ job });
  });

  app.get('/api/jobs', async (request) => {
    const query = (request.query as Record<string, unknown> | undefined) ?? {};
    const projectId = readOptionalString(query, 'projectId');
    return { jobs: deps.jobQueue.listJobs(projectId) };
  });

  app.get('/api/jobs/:id', async (request) => {
    const params = asRecord(request.params);
    const jobId = readRequiredString(params, 'id');
    const job = deps.jobQueue.getJob(jobId);
    if (!job) {
      throw new StudioError('STORAGE_NOT_FOUND', `Job not found: ${jobId}`, { jobId });
    }
    return { job };
  });

  app.post('/api/jobs/:id/cancel', async (request) => {
    const params = asRecord(request.params);
    const jobId = readRequiredString(params, 'id');
    const job = deps.jobQueue.cancelJob(jobId);
    return { job };
  });

  app.get('/api/events', async (request, reply) => {
    reply.hijack();

    const raw = reply.raw;
    raw.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });

    raw.write(': connected\n\n');

    const unsubscribe = deps.eventBus.subscribe((event) => {
      if (raw.writableEnded) return;
      raw.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
    });

    const pingTimer = setInterval(() => {
      if (!raw.writableEnded) {
        raw.write(': ping\n\n');
      }
    }, 15_000);
    pingTimer.unref();

    const cleanup = () => {
      clearInterval(pingTimer);
      unsubscribe();
      activeSseClosers.delete(cleanup);
      if (!raw.writableEnded) {
        raw.end();
      }
    };

    activeSseClosers.add(cleanup);
    request.raw.once('close', cleanup);
  });
}
