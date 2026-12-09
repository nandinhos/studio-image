export interface JsonRpcErrorPayload {
  readonly code: number;
  readonly message: string;
  readonly data?: unknown;
}

export interface JsonRpcRequest {
  readonly jsonrpc: '2.0';
  readonly id: number;
  readonly method: string;
  readonly params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  readonly jsonrpc?: '2.0';
  readonly id: number;
  readonly result?: unknown;
  readonly error?: JsonRpcErrorPayload;
}

export interface JsonRpcNotification {
  readonly jsonrpc?: '2.0';
  readonly method: string;
  readonly params?: Record<string, unknown>;
}

const PII_KEYS: ReadonlySet<string> = new Set([
  'email',
  'userId',
  'accountId',
  'chatgptAccountId',
]);

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === 'string' ? value : null;
}

export function readBoolean(record: Record<string, unknown>, key: string): boolean | null {
  const value = record[key];
  return typeof value === 'boolean' ? value : null;
}

export function readNumber(record: Record<string, unknown>, key: string): number | null {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Remove recursivamente chaves de PII (`email`, `userId`, `accountId`, `chatgptAccountId`).
 */
export function redactPiiFromObject(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => redactPiiFromObject(item));
  }
  if (!isRecord(value)) {
    return value;
  }

  const sanitized: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (PII_KEYS.has(key)) {
      sanitized[key] = '<REDACTED>';
    } else {
      sanitized[key] = redactPiiFromObject(entry);
    }
  }
  return sanitized;
}
