import {
  StudioError,
  type AccountStatus,
  type IStudioTransport,
  type StudioSseEvent,
  type TransportEndpointConfig,
} from '@nando/contracts';
import { WebHttpTransport } from './web-http-transport.js';

export interface SidecarStatusPayload {
  readonly ready: boolean;
  readonly baseUrl: string | null;
  readonly port: number | null;
  readonly token: string | null;
  readonly workspaceDir: string | null;
  readonly version: string | null;
  readonly lastError: string | null;
}

export interface PickedImagePayload {
  readonly fileName: string;
  readonly dataBase64: string;
}

export type TauriInvokeFn = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

export interface TauriBridgeTransportOptions {
  readonly invokeImpl?: TauriInvokeFn;
  readonly pollIntervalMs?: number;
  readonly readyTimeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function defaultInvoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const mod = await import('@tauri-apps/api/core');
  return mod.invoke<T>(cmd, args);
}

/**
 * Implementação Desktop (Tauri v2) de `IStudioTransport`:
 * obtém porta + token efêmero via IPC (`get_sidecar_status`) e delega HTTP/SSE ao loopback.
 */
export class TauriBridgeTransport implements IStudioTransport {
  private readonly invokeFn: TauriInvokeFn;
  private readonly pollIntervalMs: number;
  private readonly readyTimeoutMs: number;
  private readonly fetchImpl?: typeof fetch;

  private httpDelegate: WebHttpTransport | null = null;
  private endpointConfig: TransportEndpointConfig | null = null;

  constructor(options: TauriBridgeTransportOptions = {}) {
    this.invokeFn = options.invokeImpl ?? defaultInvoke;
    this.pollIntervalMs = options.pollIntervalMs ?? 80;
    this.readyTimeoutMs = options.readyTimeoutMs ?? 15_000;
    this.fetchImpl = options.fetchImpl;
  }

  async waitUntilReady(): Promise<WebHttpTransport> {
    if (this.httpDelegate !== null) {
      return this.httpDelegate;
    }

    const deadline = Date.now() + this.readyTimeoutMs;
    while (Date.now() < deadline) {
      const status = await this.invokeFn<SidecarStatusPayload>('get_sidecar_status');

      if (status.lastError) {
        throw new StudioError('PROVIDER_FAILURE', `Sidecar startup error: ${status.lastError}`);
      }

      if (status.ready && status.baseUrl && status.token) {
        this.endpointConfig = {
          baseUrl: status.baseUrl,
          token: status.token,
          mode: 'tauri-sidecar',
        };
        this.httpDelegate = new WebHttpTransport({
          baseUrl: status.baseUrl,
          token: status.token,
          fetchImpl: this.fetchImpl,
        });
        return this.httpDelegate;
      }

      await new Promise((r) => setTimeout(r, this.pollIntervalMs));
    }

    throw new StudioError('JOB_TIMEOUT', `Timed out waiting for Tauri sidecar (${this.readyTimeoutMs}ms).`);
  }

  async getEndpointConfig(): Promise<TransportEndpointConfig> {
    if (this.endpointConfig === null) {
      await this.waitUntilReady();
    }
    return this.endpointConfig!;
  }

  async getAccountStatus(): Promise<AccountStatus> {
    const http = await this.waitUntilReady();
    return http.getAccountStatus();
  }

  subscribeEvents(onEvent: (event: StudioSseEvent) => void): () => void {
    if (this.httpDelegate === null) {
      return () => {};
    }
    return this.httpDelegate.subscribeEvents(onEvent);
  }

  async openExternalUrl(url: string): Promise<void> {
    await this.invokeFn('open_external_url', { url });
  }

  async setSecret(key: string, value: string): Promise<void> {
    await this.invokeFn('secret_set', { key, value });
  }

  async deleteSecret(key: string): Promise<void> {
    await this.invokeFn('secret_delete', { key });
  }

  async hasSecret(key: string): Promise<boolean> {
    return this.invokeFn<boolean>('secret_has', { key });
  }

  async pickImageFile(): Promise<PickedImagePayload | null> {
    return this.invokeFn<PickedImagePayload | null>('pick_image_file');
  }

  async saveExportedFile(defaultName: string, dataBase64: string): Promise<string | null> {
    return this.invokeFn<string | null>('save_exported_file', { defaultName, dataBase64 });
  }
}
