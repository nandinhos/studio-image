import Fastify, { type FastifyInstance } from 'fastify';
import { StudioError, isStudioError } from '@nando/contracts';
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
}

export interface StudioServerHandle {
  readonly app: FastifyInstance;
  readonly token: string;
  readonly port: number;
  readonly baseUrl: string;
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
    close: async () => {
      await app.close();
    },
  };
}
