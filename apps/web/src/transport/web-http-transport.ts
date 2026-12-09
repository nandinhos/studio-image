import {
  StudioError,
  type AccountStatus,
  type AssetRecord,
  type ComposedPromptResult,
  type DeterministicAdjustmentParams,
  type IStudioTransport,
  type JobRecord,
  type PhotographicParams,
  type PreservationProtocol,
  type ProjectRecord,
  type PromptCompositionInput,
  type ProviderAuthActionResult,
  type ProviderCapabilities,
  type ProviderModelInfo,
  type SmartPresetRecord,
  type StudioCommandDefinition,
  type StudioCommandId,
  type StudioErrorCode,
  type StudioGroupDefinition,
  type StudioSseEvent,
  type TransportEndpointConfig,
} from '@nando/contracts';

const SESSION_STORAGE_KEY = 'nando_studio_loopback_token';

export interface AccountOverviewResponse {
  readonly capabilities: ProviderCapabilities;
  readonly account: AccountStatus;
  readonly models: readonly ProviderModelInfo[];
}

export interface ProviderSummaryDto {
  readonly id: string;
  readonly displayName: string;
  readonly installed: boolean;
  readonly capabilities: ProviderCapabilities;
  readonly account: AccountStatus;
  readonly models: readonly ProviderModelInfo[];
}

export interface ProvidersListResponse {
  readonly providers: readonly ProviderSummaryDto[];
  readonly activeProviderId: string;
}

export interface PromptCatalogResponse {
  readonly studios: readonly StudioGroupDefinition[];
  readonly commands: readonly StudioCommandDefinition[];
  readonly defaults: PromptCompositionInput;
}

export interface ProjectHistoryResponse {
  readonly project: ProjectRecord;
  readonly assets: readonly AssetRecord[];
  readonly lineage: readonly AssetRecord[];
}

export interface ExportAssetResponse {
  readonly export: {
    readonly assetId: string;
    readonly exportedPath: string;
    readonly sha256: string;
    readonly bytes: number;
  };
}

export interface DeleteAssetResponse {
  readonly deleted: boolean;
  readonly assetId: string;
  readonly reparentedChildren: number;
}

export interface WebHttpTransportOptions {
  readonly baseUrl?: string;
  readonly token?: string;
  readonly fetchImpl?: typeof fetch;
}

/**
 * Extrai `#token=<hex>` do fragmento de URL (e limpa da barra de endereço via `history.replaceState`
 * quando em navegador) para evitar vazamento em histórico e referrer.
 */
export function extractAndScrubTokenFromLocation(
  loc: { readonly hash: string; readonly pathname: string; readonly search: string },
  replaceState?: (data: unknown, unused: string, url: string) => void,
  storage?: Pick<Storage, 'getItem' | 'setItem'>,
): string {
  const hash = loc.hash.startsWith('#') ? loc.hash.slice(1) : loc.hash;
  if (hash.length > 0) {
    const params = new URLSearchParams(hash);
    const tokenFromHash = params.get('token')?.trim() ?? '';
    if (tokenFromHash.length >= 24) {
      storage?.setItem(SESSION_STORAGE_KEY, tokenFromHash);
      params.delete('token');
      const remaining = params.toString();
      const nextUrl = `${loc.pathname}${loc.search}${remaining.length > 0 ? `#${remaining}` : ''}`;
      replaceState?.(null, '', nextUrl);
      return tokenFromHash;
    }
  }

  const stored = storage?.getItem(SESSION_STORAGE_KEY)?.trim() ?? '';
  if (stored.length >= 24) {
    return stored;
  }

  return '';
}

const KNOWN_ERROR_CODES: ReadonlySet<string> = new Set<StudioErrorCode>([
  'AUTH_REQUIRED',
  'AUTH_FORBIDDEN_FALLBACK',
  'CAPABILITY_UNSUPPORTED',
  'RATE_LIMIT_EXCEEDED',
  'SECURITY_PATH_ISOLATION',
  'SECURITY_INVALID_MIME',
  'SECURITY_ORIGINAL_OVERWRITE',
  'SECURITY_UNAUTHORIZED_HTTP',
  'VALIDATION_ERROR',
  'JOB_CANCELLED',
  'JOB_TIMEOUT',
  'PROVIDER_FAILURE',
  'STORAGE_NOT_FOUND',
]);

function toStudioError(status: number, payload: unknown): StudioError {
  if (
    typeof payload === 'object' &&
    payload !== null &&
    'error' in payload &&
    typeof (payload as { error: unknown }).error === 'object' &&
    (payload as { error: unknown }).error !== null
  ) {
    const errObj = (payload as { error: { code?: unknown; message?: unknown } }).error;
    const rawCode =
      typeof errObj.code === 'string' && KNOWN_ERROR_CODES.has(errObj.code)
        ? (errObj.code as StudioErrorCode)
        : status === 401 || status === 403
          ? 'SECURITY_UNAUTHORIZED_HTTP'
          : 'PROVIDER_FAILURE';
    const message = typeof errObj.message === 'string' ? errObj.message : `HTTP ${status}`;
    return new StudioError(rawCode, message, { status });
  }
  return new StudioError(
    status === 401 || status === 403 ? 'SECURITY_UNAUTHORIZED_HTTP' : 'PROVIDER_FAILURE',
    `HTTP request failed with status ${status}`,
    { status },
  );
}

/**
 * Implementação Web Loopback de `IStudioTransport` com token efêmero, API NIS e SSE em tempo real.
 */
export class WebHttpTransport implements IStudioTransport {
  private baseUrl: string;
  private token: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: WebHttpTransportOptions = {}) {
    const defaultBaseUrl =
      typeof window !== 'undefined' && window.location ? window.location.origin : 'http://127.0.0.1:0';
    this.baseUrl = (options.baseUrl ?? defaultBaseUrl).replace(/\/+$/, '');
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);

    if (options.token !== undefined) {
      this.token = options.token;
    } else if (typeof window !== 'undefined') {
      this.token = extractAndScrubTokenFromLocation(
        window.location,
        window.history?.replaceState?.bind(window.history),
        window.sessionStorage,
      );
    } else {
      this.token = '';
    }
  }

  setToken(token: string): void {
    this.token = token.trim();
    if (typeof window !== 'undefined' && this.token.length >= 24) {
      window.sessionStorage.setItem(SESSION_STORAGE_KEY, this.token);
    }
  }

  configureEndpoint(baseUrl: string, token: string): void {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.token = token.trim();
  }

  hasToken(): boolean {
    return this.token.length >= 24;
  }

  async getEndpointConfig(): Promise<TransportEndpointConfig> {
    return {
      baseUrl: this.baseUrl,
      token: this.token,
      mode: 'web-loopback',
    };
  }

  async getAccountStatus(): Promise<AccountStatus> {
    const overview = await this.getAccountOverview();
    return overview.account;
  }

  async getAccountOverview(): Promise<AccountOverviewResponse> {
    return this.requestJson<AccountOverviewResponse>('/api/account/status');
  }

  async listProviders(): Promise<ProvidersListResponse> {
    return this.requestJson<ProvidersListResponse>('/api/providers');
  }

  async startProviderAuth(
    providerId: string,
    input?: { readonly apiKey?: string },
  ): Promise<ProviderAuthActionResult> {
    const res = await this.requestJson<{ auth: ProviderAuthActionResult }>(
      `/api/providers/${encodeURIComponent(providerId)}/auth/start`,
      {
        method: 'POST',
        body: JSON.stringify(input ?? {}),
      },
    );
    return res.auth;
  }

  async logoutProvider(providerId: string): Promise<ProviderAuthActionResult> {
    const res = await this.requestJson<{ auth: ProviderAuthActionResult }>(
      `/api/providers/${encodeURIComponent(providerId)}/auth/logout`,
      {
        method: 'POST',
        body: JSON.stringify({}),
      },
    );
    return res.auth;
  }

  async getPromptCatalog(): Promise<PromptCatalogResponse> {
    return this.requestJson<PromptCatalogResponse>('/api/prompt/catalog');
  }

  async composePrompt(input: PromptCompositionInput): Promise<ComposedPromptResult> {
    return this.requestJson<ComposedPromptResult>('/api/prompt/compose', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  }

  async listPresets(): Promise<readonly SmartPresetRecord[]> {
    const res = await this.requestJson<{ presets: SmartPresetRecord[] }>('/api/presets');
    return res.presets;
  }

  async createPreset(input: {
    readonly name: string;
    readonly description?: string;
    readonly commands: readonly StudioCommandId[];
    readonly photographic?: Partial<PhotographicParams>;
    readonly preservation?: Partial<PreservationProtocol>;
    readonly artisticDirection?: string;
  }): Promise<SmartPresetRecord> {
    const res = await this.requestJson<{ preset: SmartPresetRecord }>('/api/presets', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return res.preset;
  }

  async deletePreset(presetId: string): Promise<void> {
    await this.requestJson<{ deleted: boolean }>(`/api/presets/${encodeURIComponent(presetId)}`, {
      method: 'DELETE',
    });
  }

  async getSettings(): Promise<Record<string, unknown>> {
    const res = await this.requestJson<{ settings: Record<string, unknown> }>('/api/settings');
    return res.settings;
  }

  async updateSettings(patch: Record<string, unknown>): Promise<Record<string, unknown>> {
    const res = await this.requestJson<{ settings: Record<string, unknown> }>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
    return res.settings;
  }

  async listProjects(): Promise<readonly ProjectRecord[]> {
    const res = await this.requestJson<{ projects: ProjectRecord[] }>('/api/projects');
    return res.projects;
  }

  async createProject(name: string): Promise<ProjectRecord> {
    const res = await this.requestJson<{ project: ProjectRecord }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify({ name }),
    });
    return res.project;
  }

  async getProjectHistory(projectId: string, focusAssetId?: string): Promise<ProjectHistoryResponse> {
    const suffix = focusAssetId ? `?focusAssetId=${encodeURIComponent(focusAssetId)}` : '';
    return this.requestJson<ProjectHistoryResponse>(`/api/projects/${encodeURIComponent(projectId)}/assets${suffix}`);
  }

  async importAssetBase64(projectId: string, imageBase64: string): Promise<AssetRecord> {
    const res = await this.requestJson<{ asset: AssetRecord }>('/api/assets/import', {
      method: 'POST',
      body: JSON.stringify({ projectId, imageBase64 }),
    });
    return res.asset;
  }

  async fetchAssetBlobUrl(assetId: string): Promise<string> {
    const response = await this.fetchImpl(`${this.baseUrl}/api/assets/${encodeURIComponent(assetId)}/file`, {
      headers: {
        Authorization: `Bearer ${this.token}`,
      },
    });
    if (!response.ok) {
      let payload: unknown = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      throw toStudioError(response.status, payload);
    }
    const blob = await response.blob();
    return URL.createObjectURL(blob);
  }

  async fetchAssetBase64(assetId: string): Promise<string> {
    const response = await this.fetchImpl(`${this.baseUrl}/api/assets/${encodeURIComponent(assetId)}/file`, {
      headers: {
        Authorization: `Bearer ${this.token}`,
      },
    });
    if (!response.ok) {
      let payload: unknown = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      throw toStudioError(response.status, payload);
    }
    const buffer = await response.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const slice = bytes.subarray(i, i + chunkSize);
      binary += String.fromCharCode(...slice);
    }
    return btoa(binary);
  }

  async applyAdjustments(assetId: string, params: DeterministicAdjustmentParams): Promise<AssetRecord> {
    const res = await this.requestJson<{ asset: AssetRecord }>(
      `/api/assets/${encodeURIComponent(assetId)}/adjust`,
      {
        method: 'POST',
        body: JSON.stringify(params),
      },
    );
    return res.asset;
  }

  async exportAsset(assetId: string, destinationPath: string, overwrite = false): Promise<ExportAssetResponse> {
    return this.requestJson<ExportAssetResponse>(`/api/assets/${encodeURIComponent(assetId)}/export`, {
      method: 'POST',
      body: JSON.stringify({ destinationPath, overwrite }),
    });
  }

  async deleteAsset(assetId: string): Promise<DeleteAssetResponse> {
    return this.requestJson<DeleteAssetResponse>(`/api/assets/${encodeURIComponent(assetId)}`, {
      method: 'DELETE',
    });
  }

  async enqueueGenerate(input: {
    readonly projectId: string;
    readonly prompt: string;
    readonly model?: string;
    readonly providerId?: string;
    readonly transparentBackground?: boolean;
  }): Promise<JobRecord> {
    const res = await this.requestJson<{ job: JobRecord }>('/api/jobs/generate', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return res.job;
  }

  async enqueueEdit(input: {
    readonly projectId: string;
    readonly sourceAssetId: string;
    readonly prompt: string;
    readonly model?: string;
    readonly providerId?: string;
  }): Promise<JobRecord> {
    const res = await this.requestJson<{ job: JobRecord }>('/api/jobs/edit', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return res.job;
  }

  async listJobs(projectId?: string): Promise<readonly JobRecord[]> {
    const suffix = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    const res = await this.requestJson<{ jobs: JobRecord[] }>(`/api/jobs${suffix}`);
    return res.jobs;
  }

  async cancelJob(jobId: string): Promise<JobRecord> {
    const res = await this.requestJson<{ job: JobRecord }>(`/api/jobs/${encodeURIComponent(jobId)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    return res.job;
  }

  subscribeEvents(onEvent: (event: StudioSseEvent) => void): () => void {
    if (typeof EventSource === 'undefined' || !this.hasToken()) {
      return () => {};
    }

    const url = `${this.baseUrl}/api/events?token=${encodeURIComponent(this.token)}`;
    const es = new EventSource(url);
    const eventTypes: readonly StudioSseEvent['type'][] = [
      'job.started',
      'job.progress',
      'job.completed',
      'job.failed',
      'job.cancelled',
      'account.rateLimits.updated',
      'provider.auth.updated',
    ];

    const handler = (rawEvent: MessageEvent<string>) => {
      try {
        const parsed = JSON.parse(rawEvent.data) as StudioSseEvent;
        onEvent(parsed);
      } catch {
        // ignore malformed event payload
      }
    };

    for (const type of eventTypes) {
      es.addEventListener(type, handler as EventListener);
    }

    return () => {
      for (const type of eventTypes) {
        es.removeEventListener(type, handler as EventListener);
      }
      es.close();
    };
  }

  private async requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.token}`,
    };
    if (init.body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      ...init,
      headers,
    });

    const text = await response.text();
    const payload: unknown = text.length > 0 ? JSON.parse(text) : {};

    if (!response.ok) {
      throw toStudioError(response.status, payload);
    }

    return payload as T;
  }
}
