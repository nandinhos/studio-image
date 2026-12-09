import Fastify, { type FastifyInstance } from 'fastify';
import {
  StudioError,
  isStudioError,
  type IDeterministicProcessor,
  type IImageProviderAdapter,
} from '@nando/contracts';
import type { WorkspaceArtifactStore } from '@nando/core';
import { JobQueueManager, SseEventBus } from './jobs/index.js';
import { ProviderRegistry } from './providers/provider-registry.js';
import { registerApiRoutes } from './routes/api-routes.js';
import { registerStaticUiRoutes } from './routes/static-ui.js';
import {
  assertValidSessionToken,
  extractRequestToken,
  generateSessionToken,
  isLoopbackHost,
  isLoopbackOrigin,
  mapStudioErrorToStatusCode,
  timingSafeTokenEqual,
} from './security/http-guards.js';

export interface CreateStudioServerOptions {
  readonly port?: number;
  readonly sessionToken?: string;
  readonly logger?: boolean;
  readonly store?: WorkspaceArtifactStore;
  readonly processor?: IDeterministicProcessor;
  readonly provider?: IImageProviderAdapter;
  readonly providerRegistry?: ProviderRegistry;
  readonly eventBus?: SseEventBus;
  readonly concurrency?: number;
  readonly allowedImportRootDir?: string;
  readonly allowedExportRootDir?: string;
  readonly webDistDir?: string;
}

export interface StudioServerHandle {
  readonly app: FastifyInstance;
  readonly token: string;
  readonly port: number;
  readonly baseUrl: string;
  readonly eventBus: SseEventBus;
  readonly jobQueue: JobQueueManager | null;
  close(): Promise<void>;
}

/**
 * Cria servidor Fastify estritamente confinado em `127.0.0.1` com validação de Host, Origin e Bearer token.
 */
export async function createStudioServer(
  options: CreateStudioServerOptions = {},
): Promise<StudioServerHandle> {
  const token = options.sessionToken ?? generateSessionToken();
  assertValidSessionToken(token);

  const eventBus = options.eventBus ?? new SseEventBus();
  let jobQueue: JobQueueManager | null = null;

  const app = Fastify({
    logger: options.logger ?? false,
    bodyLimit: 35 * 1024 * 1024,
  });

  app.addHook('onRequest', async (request, reply) => {
    if (!isLoopbackHost(request.headers.host)) {
      return reply.code(403).send({
        error: {
          code: 'SECURITY_UNAUTHORIZED_HTTP',
          message: 'Forbidden host header (DNS rebinding protection).',
        },
      });
    }

    if (!isLoopbackOrigin(request.headers.origin)) {
      return reply.code(403).send({
        error: {
          code: 'SECURITY_UNAUTHORIZED_HTTP',
          message: 'Forbidden cross-origin request.',
        },
      });
    }

    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Content-Type-Options', 'nosniff');

    const originHeader = request.headers.origin;
    if (typeof originHeader === 'string' && originHeader.trim().length > 0) {
      reply.header('Access-Control-Allow-Origin', originHeader.trim());
      reply.header('Vary', 'Origin');
      reply.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
      reply.header('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    }

    if (request.method === 'OPTIONS') {
      return reply.code(204).send();
    }

    const urlPath = request.url.split('?')[0] ?? request.url;
    const isProtectedPath = urlPath === '/health' || urlPath.startsWith('/api/');

    if (isProtectedPath) {
      reply.header('Cache-Control', 'no-store');
      const allowQueryToken = request.method === 'GET' && urlPath === '/api/events';
      const providedToken = extractRequestToken(request, allowQueryToken);
      if (providedToken === null || !timingSafeTokenEqual(providedToken, token)) {
        return reply.code(401).send({
          error: {
            code: 'SECURITY_UNAUTHORIZED_HTTP',
            message: 'Unauthorized: missing or invalid loopback session token.',
          },
        });
      }
    }
  });

  app.setErrorHandler((err, _request, reply) => {
    if (isStudioError(err)) {
      const statusCode = mapStudioErrorToStatusCode(err);
      return reply.code(statusCode).send({
        error: {
          code: err.code,
          message: err.message,
        },
      });
    }

    const statusCode =
      typeof (err as { statusCode?: unknown }).statusCode === 'number'
        ? (err as { statusCode: number }).statusCode
        : 500;
    const message = err instanceof Error ? err.message : 'Internal server error';
    return reply.code(statusCode >= 400 && statusCode < 600 ? statusCode : 500).send({
      error: {
        code: statusCode >= 400 && statusCode < 500 ? 'VALIDATION_ERROR' : 'PROVIDER_FAILURE',
        message,
      },
    });
  });

  app.get('/health', async () => {
    return {
      status: 'ok',
      mode: 'loopback-only',
      pid: process.pid,
    };
  });

  const resolvedRegistry = (() => {
    if (options.providerRegistry !== undefined) {
      return options.providerRegistry;
    }
    if (options.provider !== undefined) {
      const reg = new ProviderRegistry();
      reg.register({
        id: options.provider.providerId,
        displayName: options.provider.providerId,
        adapter: options.provider,
      });
      return reg;
    }
    return null;
  })();

  if (options.store !== undefined && options.processor !== undefined && resolvedRegistry !== null) {
    jobQueue = new JobQueueManager({
      store: options.store,
      processor: options.processor,
      providerRegistry: resolvedRegistry,
      eventBus,
      concurrency: options.concurrency,
    });
    await jobQueue.hydrate();

    registerApiRoutes(app, {
      store: options.store,
      processor: options.processor,
      providerRegistry: resolvedRegistry,
      jobQueue,
      eventBus,
      allowedImportRootDir: options.allowedImportRootDir,
      allowedExportRootDir: options.allowedExportRootDir,
    });
  }

  if (options.webDistDir !== undefined) {
    registerStaticUiRoutes(app, options.webDistDir);
  }

  await app.listen({ host: '127.0.0.1', port: options.port ?? 0 });
  const address = app.server.address();
  const boundPort = typeof address === 'object' && address !== null ? address.port : 0;
  if (boundPort <= 0) {
    await app.close();
    throw new StudioError('PROVIDER_FAILURE', 'Failed to bind Fastify loopback port.');
  }

  return {
    app,
    token,
    port: boundPort,
    baseUrl: `http://127.0.0.1:${boundPort}`,
    eventBus,
    jobQueue,
    close: async () => {
      if (jobQueue !== null) {
        await jobQueue.shutdown();
      }
      await app.close();
    },
  };
}
