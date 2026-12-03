/** Códigos normalizados de erro de domínio e fronteira do Nando Image Studio. */
export type StudioErrorCode =
  | 'AUTH_REQUIRED'
  | 'AUTH_FORBIDDEN_FALLBACK'
  | 'CAPABILITY_UNSUPPORTED'
  | 'RATE_LIMIT_EXCEEDED'
  | 'SECURITY_PATH_ISOLATION'
  | 'SECURITY_INVALID_MIME'
  | 'SECURITY_ORIGINAL_OVERWRITE'
  | 'SECURITY_UNAUTHORIZED_HTTP'
  | 'VALIDATION_ERROR'
  | 'JOB_CANCELLED'
  | 'JOB_TIMEOUT'
  | 'PROVIDER_FAILURE'
  | 'STORAGE_NOT_FOUND';

/** Erro estruturado compartilhado entre core, adapters, servidor HTTP e UI. */
export class StudioError extends Error {
  readonly code: StudioErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: StudioErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'StudioError';
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

export function isStudioError(value: unknown): value is StudioError {
  return value instanceof StudioError;
}
