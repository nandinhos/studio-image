import crypto from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { StudioError } from '@nando/contracts';

const LOOPBACK_HOST_PATTERN = /^(127\.0\.0\.1|localhost)(:\d+)?$/i;
const LOOPBACK_ORIGIN_PATTERN = /^(https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?|tauri:\/\/localhost|https?:\/\/tauri\.localhost)$/i;

export const MIN_SESSION_TOKEN_BYTES = 24;

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function assertValidSessionToken(token: string): void {
  if (Buffer.byteLength(token, 'utf8') < MIN_SESSION_TOKEN_BYTES) {
    throw new StudioError(
      'SECURITY_UNAUTHORIZED_HTTP',
      `Session token must be at least ${MIN_SESSION_TOKEN_BYTES} bytes.`,
    );
  }
}

export function isLoopbackHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  return LOOPBACK_HOST_PATTERN.test(hostHeader.trim());
}

export function isLoopbackOrigin(originHeader: string | undefined): boolean {
  if (originHeader === undefined) return true;
  return LOOPBACK_ORIGIN_PATTERN.test(originHeader.trim());
}

export function timingSafeTokenEqual(provided: string, expected: string): boolean {
  const bufA = Buffer.from(provided, 'utf8');
  const bufB = Buffer.from(expected, 'utf8');
  if (bufA.length !== bufB.length || bufA.length === 0) {
    return false;
  }
  return crypto.timingSafeEqual(bufA, bufB);
}

export function extractRequestToken(request: FastifyRequest, allowQueryToken: boolean): string | null {
  const authHeader = request.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token.length > 0) {
      return token;
    }
  }

  if (allowQueryToken) {
    const query = request.query as Record<string, unknown> | undefined;
    if (query && typeof query.token === 'string' && query.token.trim().length > 0) {
      return query.token.trim();
    }
  }

  return null;
}

export function mapStudioErrorToStatusCode(error: StudioError): number {
  switch (error.code) {
    case 'VALIDATION_ERROR':
    case 'SECURITY_INVALID_MIME':
    case 'CAPABILITY_UNSUPPORTED':
      return 400;
    case 'AUTH_REQUIRED':
    case 'SECURITY_UNAUTHORIZED_HTTP':
      return 401;
    case 'AUTH_FORBIDDEN_FALLBACK':
    case 'SECURITY_PATH_ISOLATION':
      return 403;
    case 'STORAGE_NOT_FOUND':
      return 404;
    case 'SECURITY_ORIGINAL_OVERWRITE':
    case 'JOB_CANCELLED':
      return 409;
    case 'RATE_LIMIT_EXCEEDED':
      return 429;
    case 'PROVIDER_FAILURE':
      return 502;
    case 'JOB_TIMEOUT':
      return 504;
  }
}
