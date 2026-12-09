export type AuthMode = 'chatgpt_individual' | 'byok_api_key' | 'local_runtime' | 'unauthenticated';

export interface ProviderCapabilities {
  readonly providerId: string;
  readonly imageGeneration: boolean;
  readonly imageEditing: boolean;
  readonly streamingProgress: boolean;
  readonly supportsCancel: boolean;
}

export interface RateLimitWindow {
  readonly usedPercent: number;
  readonly windowDurationMins: number;
  readonly resetsAtEpochSec: number;
}

export interface RateLimitSummary {
  readonly ordinaryUsageAllowed: boolean;
  readonly primary: RateLimitWindow | null;
  readonly secondary: RateLimitWindow | null;
  readonly hasPaidCredits: boolean;
}

export interface AccountStatus {
  readonly authenticated: boolean;
  readonly authMode: AuthMode;
  readonly planType: string | null;
  readonly rateLimits: RateLimitSummary | null;
}

export interface ProviderModelInfo {
  readonly id: string;
  readonly displayName: string;
  readonly isDefault: boolean;
  readonly inputModalities: readonly ('text' | 'image')[];
}

export interface ImageGenerationRequest {
  readonly jobId: string;
  readonly prompt: string;
  readonly model?: string;
  readonly workspaceDir: string;
  readonly transparentBackground?: boolean;
  readonly timeoutMs?: number;
}

export interface ImageEditRequest {
  readonly jobId: string;
  readonly prompt: string;
  readonly inputImagePath: string;
  readonly model?: string;
  readonly workspaceDir: string;
  readonly timeoutMs?: number;
}

export interface GeneratedArtifactCandidate {
  readonly tempFilePath: string;
  readonly generationId: string | null;
  readonly revisedPrompt: string | null;
}

export interface ProviderProgressEvent {
  readonly jobId: string;
  readonly phase: 'starting' | 'generating' | 'finalizing';
  readonly message: string;
  readonly timestamp: string;
}

export interface ProviderAuthStartInput {
  readonly apiKey?: string;
}

export interface ProviderAuthActionResult {
  readonly providerId: string;
  readonly installed: boolean;
  readonly account: AccountStatus;
  readonly authUrl?: string | null;
  readonly message: string;
}

/** Contrato agnóstico de provedor de geração/edição assistida por IA. */
export interface IImageProviderAdapter {
  readonly providerId: string;
  getCapabilities(): Promise<ProviderCapabilities>;
  getAccountStatus(): Promise<AccountStatus>;
  isInstalled?(): Promise<boolean>;
  startAuth?(input?: ProviderAuthStartInput): Promise<ProviderAuthActionResult>;
  logout?(): Promise<ProviderAuthActionResult>;
  listModels(): Promise<readonly ProviderModelInfo[]>;
  generate(
    request: ImageGenerationRequest,
    onProgress: (event: ProviderProgressEvent) => void,
    signal: AbortSignal,
  ): Promise<GeneratedArtifactCandidate>;
  edit(
    request: ImageEditRequest,
    onProgress: (event: ProviderProgressEvent) => void,
    signal: AbortSignal,
  ): Promise<GeneratedArtifactCandidate>;
}
