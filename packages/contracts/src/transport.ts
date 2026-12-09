import type { AccountStatus, RateLimitSummary } from './provider.js';
import type { AssetRecord } from './storage.js';

export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface JobRecord {
  readonly id: string;
  readonly projectId: string;
  readonly kind: 'generate' | 'edit';
  readonly status: JobStatus;
  readonly prompt: string;
  readonly sourceAssetId: string | null;
  readonly resultAssetId: string | null;
  readonly errorCode: string | null;
  readonly errorMessage: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type StudioSseEvent =
  | { readonly type: 'job.started'; readonly jobId: string; readonly timestamp: string }
  | { readonly type: 'job.progress'; readonly jobId: string; readonly phase: string; readonly message: string; readonly timestamp: string }
  | { readonly type: 'job.completed'; readonly jobId: string; readonly asset: AssetRecord; readonly timestamp: string }
  | { readonly type: 'job.failed'; readonly jobId: string; readonly errorCode: string; readonly message: string; readonly timestamp: string }
  | { readonly type: 'job.cancelled'; readonly jobId: string; readonly timestamp: string }
  | { readonly type: 'account.rateLimits.updated'; readonly rateLimits: RateLimitSummary; readonly timestamp: string }
  | {
      readonly type: 'provider.auth.updated';
      readonly providerId: string;
      readonly installed: boolean;
      readonly account: AccountStatus;
      readonly timestamp: string;
    };

export interface TransportEndpointConfig {
  readonly baseUrl: string;
  readonly token: string;
  readonly mode: 'web-loopback' | 'tauri-sidecar';
}

/** Fronteira de transporte do frontend (desacopla Web Local de Tauri Desktop). */
export interface IStudioTransport {
  getEndpointConfig(): Promise<TransportEndpointConfig>;
  getAccountStatus(): Promise<AccountStatus>;
  subscribeEvents(onEvent: (event: StudioSseEvent) => void): () => void;
}
