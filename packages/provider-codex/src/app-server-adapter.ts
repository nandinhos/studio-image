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
  type RateLimitSummary,
} from '@nando/contracts';
import {
  CodexAppServerClient,
  type CodexAppServerClientOptions,
} from './app-server-client.js';
import { mapAccountStatus, mapModelsList, mapRateLimitsSnapshot } from './mappers.js';
import { isRecord, readBoolean } from './protocol-types.js';

export interface CodexAppServerAdapterOptions {
  readonly client?: CodexAppServerClient;
  readonly clientOptions?: CodexAppServerClientOptions;
  readonly onRateLimitsUpdated?: (summary: RateLimitSummary) => void;
  readonly codexHomeFallback?: string;
}

/**
 * Adapter primário de geração e edição via `codex app-server --stdio` (conta individual ChatGPT).
 */
export class CodexAppServerAdapter implements IImageProviderAdapter {
  readonly providerId = 'codex-app-server';

  protected readonly client: CodexAppServerClient;
  private readonly ownsClient: boolean;
  protected readonly onRateLimitsUpdated?: (summary: RateLimitSummary) => void;
  protected readonly codexHomeFallback?: string;

  constructor(options: CodexAppServerAdapterOptions = {}) {
    if (options.client !== undefined) {
      this.client = options.client;
      this.ownsClient = false;
    } else {
      this.client = new CodexAppServerClient(options.clientOptions);
      this.ownsClient = true;
    }
    this.onRateLimitsUpdated = options.onRateLimitsUpdated;
    this.codexHomeFallback = options.codexHomeFallback;
  }

  async close(): Promise<void> {
    if (this.ownsClient) {
      await this.client.close();
    }
  }

  async getCapabilities(): Promise<ProviderCapabilities> {
    const raw = await this.client.request<unknown>('modelProvider/capabilities/read', {});
    const record = isRecord(raw) ? raw : {};
    const imageGeneration = readBoolean(record, 'imageGeneration') ?? false;

    return {
      providerId: this.providerId,
      imageGeneration,
      imageEditing: imageGeneration,
      streamingProgress: true,
      supportsCancel: true,
    };
  }

  async getAccountStatus(): Promise<AccountStatus> {
    const accountRaw = await this.client.request<unknown>('account/read', {});
    const preliminary = mapAccountStatus(accountRaw, null);
    if (!preliminary.authenticated) {
      return preliminary;
    }

    let rateLimitsRaw: unknown = null;
    try {
      rateLimitsRaw = await this.client.request<unknown>('account/rateLimits/read', {});
    } catch {
      rateLimitsRaw = null;
    }

    const mapped = mapAccountStatus(accountRaw, rateLimitsRaw);
    if (mapped.rateLimits && this.onRateLimitsUpdated) {
      this.onRateLimitsUpdated(mapped.rateLimits);
    }
    return mapped;
  }

  async listModels(): Promise<readonly ProviderModelInfo[]> {
    const raw = await this.client.request<unknown>('model/list', {});
    return mapModelsList(raw);
  }

  async generate(
    _request: ImageGenerationRequest,
    _onProgress: (event: ProviderProgressEvent) => void,
    _signal: AbortSignal,
  ): Promise<GeneratedArtifactCandidate> {
    throw new StudioError('CAPABILITY_UNSUPPORTED', 'generate() will be implemented in P2.T3.');
  }

  async edit(
    _request: ImageEditRequest,
    _onProgress: (event: ProviderProgressEvent) => void,
    _signal: AbortSignal,
  ): Promise<GeneratedArtifactCandidate> {
    throw new StudioError('CAPABILITY_UNSUPPORTED', 'edit() will be implemented in P2.T3.');
  }
}

export { mapRateLimitsSnapshot };
