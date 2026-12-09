import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import {
  StudioError,
  validatePromptText,
  type AccountStatus,
  type GeneratedArtifactCandidate,
  type IImageProviderAdapter,
  type ImageEditRequest,
  type ImageGenerationRequest,
  type ImageMimeType,
  type ProviderAuthActionResult,
  type ProviderAuthStartInput,
  type ProviderCapabilities,
  type ProviderModelInfo,
  type ProviderProgressEvent,
} from '@nando/contracts';
import {
  assertImageMime,
  detectImageMimeFromFile,
  resolveConfinedPath,
  sha256File,
} from '@nando/core';

export interface GeminiInlineData {
  readonly data?: string;
  readonly mimeType?: string;
}

export interface GeminiPart {
  readonly text?: string;
  readonly inlineData?: GeminiInlineData;
}

export interface GeminiCandidate {
  readonly content?: {
    readonly parts?: readonly GeminiPart[];
  };
}

export interface GeminiGenerateResponse {
  readonly text?: string;
  readonly data?: string;
  readonly candidates?: readonly GeminiCandidate[];
}

export interface GeminiGenerateClient {
  generateContent(params: {
    readonly model: string;
    readonly contents: unknown;
    readonly config?: {
      readonly responseModalities?: readonly string[];
      readonly abortSignal?: AbortSignal;
    };
  }): Promise<GeminiGenerateResponse>;
}

export interface GeminiImageProviderOptions {
  readonly getApiKey?: () => string | null;
  readonly defaultModel?: string;
  readonly defaultTimeoutMs?: number;
  readonly clientFactory?: (apiKey: string) => GeminiGenerateClient;
}

const DEFAULT_GEMINI_IMAGE_MODEL = 'gemini-2.5-flash-image';
const DEFAULT_GEMINI_TIMEOUT_MS = 120_000;

function sanitizeJobId(jobId: string): string {
  const cleaned = jobId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  return cleaned.length > 0 ? cleaned : crypto.randomUUID();
}

function mimeToExtension(mime: ImageMimeType): string {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/jpeg') return 'jpg';
  return 'webp';
}

function createDefaultGeminiClient(apiKey: string): GeminiGenerateClient {
  const ai = new GoogleGenAI({ apiKey });
  return {
    async generateContent(params) {
      const response = await ai.models.generateContent({
        model: params.model,
        contents: params.contents as never,
        config: {
          responseModalities: params.config?.responseModalities
            ? [...params.config.responseModalities]
            : ['TEXT', 'IMAGE'],
          abortSignal: params.config?.abortSignal,
        },
      });
      return response as unknown as GeminiGenerateResponse;
    },
  };
}

function extractImageAndNotes(response: GeminiGenerateResponse): {
  readonly base64Data: string | null;
  readonly revisedPrompt: string | null;
} {
  let base64Data: string | null = typeof response.data === 'string' && response.data.length > 0 ? response.data : null;
  const textParts: string[] = [];

  for (const candidate of response.candidates ?? []) {
    for (const part of candidate.content?.parts ?? []) {
      if (typeof part.inlineData?.data === 'string' && part.inlineData.data.length > 0 && base64Data === null) {
        base64Data = part.inlineData.data;
      }
      if (typeof part.text === 'string' && part.text.trim().length > 0) {
        textParts.push(part.text.trim());
      }
    }
  }

  const revisedPrompt =
    textParts.length > 0
      ? textParts.join('\n')
      : typeof response.text === 'string' && response.text.trim().length > 0
        ? response.text.trim()
        : null;

  return { base64Data, revisedPrompt };
}

/**
 * Adapter oficial Google Gemini / Imagen usando `@google/genai`,
 * com credencial explícita (keyring/config), sandbox por job e preservação SHA-256.
 */
export class GeminiImageProviderAdapter implements IImageProviderAdapter {
  readonly providerId = 'google-gemini';

  private readonly getApiKey: () => string | null;
  private readonly defaultModel: string;
  private readonly defaultTimeoutMs: number;
  private readonly clientFactory: (apiKey: string) => GeminiGenerateClient;
  private runtimeApiKey: string | null = null;
  private loggedOutExplicitly = false;

  constructor(options: GeminiImageProviderOptions = {}) {
    this.getApiKey = options.getApiKey ?? (() => null);
    this.defaultModel = options.defaultModel ?? DEFAULT_GEMINI_IMAGE_MODEL;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_GEMINI_TIMEOUT_MS;
    this.clientFactory = options.clientFactory ?? createDefaultGeminiClient;
  }

  setApiKey(key: string | null): void {
    if (typeof key !== 'string' || key.trim().length === 0) {
      this.runtimeApiKey = null;
      this.loggedOutExplicitly = true;
      return;
    }
    this.runtimeApiKey = key.trim();
    this.loggedOutExplicitly = false;
  }

  async isInstalled(): Promise<boolean> {
    return true;
  }

  async startAuth(input?: ProviderAuthStartInput): Promise<ProviderAuthActionResult> {
    const raw = input?.apiKey;
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (trimmed.length < 10 || /[\r\n]/.test(trimmed)) {
      throw new StudioError(
        'VALIDATION_ERROR',
        'Google Gemini API key must be at least 10 characters long.',
      );
    }

    this.setApiKey(trimmed);
    const account = await this.getAccountStatus();

    return {
      providerId: this.providerId,
      installed: true,
      account,
      authUrl: null,
      message: 'Google Gemini API key configured in memory.',
    };
  }

  async logout(): Promise<ProviderAuthActionResult> {
    this.setApiKey(null);
    const account = await this.getAccountStatus();

    return {
      providerId: this.providerId,
      installed: true,
      account,
      authUrl: null,
      message: 'Google Gemini credentials cleared from memory.',
    };
  }

  async getCapabilities(): Promise<ProviderCapabilities> {
    return {
      providerId: this.providerId,
      imageGeneration: true,
      imageEditing: true,
      streamingProgress: true,
      supportsCancel: true,
    };
  }

  async getAccountStatus(): Promise<AccountStatus> {
    const key = this.resolveExplicitApiKey();
    if (!key) {
      return {
        authenticated: false,
        authMode: 'unauthenticated',
        planType: null,
        rateLimits: null,
      };
    }

    return {
      authenticated: true,
      authMode: 'byok_api_key',
      planType: 'gemini',
      rateLimits: null,
    };
  }

  async listModels(): Promise<readonly ProviderModelInfo[]> {
    return [
      {
        id: 'gemini-2.5-flash-image',
        displayName: 'Gemini 2.5 Flash Image',
        isDefault: true,
        inputModalities: ['text', 'image'],
      },
      {
        id: 'gemini-3-pro-image-preview',
        displayName: 'Gemini 3 Pro Image',
        isDefault: false,
        inputModalities: ['text', 'image'],
      },
    ];
  }

  async generate(
    request: ImageGenerationRequest,
    onProgress: (event: ProviderProgressEvent) => void,
    signal: AbortSignal,
  ): Promise<GeneratedArtifactCandidate> {
    const prompt = validatePromptText(request.prompt);
    const apiKey = this.requireApiKey();
    const jobSandboxDir = this.prepareJobSandbox(request.workspaceDir, request.jobId);

    const instruction = request.transparentBackground
      ? `${prompt}\n\nGenerate the image with a clean transparent background.`
      : prompt;

    return this.runGenerateContent({
      apiKey,
      jobId: request.jobId,
      jobSandboxDir,
      model: request.model ?? this.defaultModel,
      timeoutMs: request.timeoutMs ?? this.defaultTimeoutMs,
      contents: [{ role: 'user', parts: [{ text: instruction }] }],
      onProgress,
      signal,
    });
  }

  async edit(
    request: ImageEditRequest,
    onProgress: (event: ProviderProgressEvent) => void,
    signal: AbortSignal,
  ): Promise<GeneratedArtifactCandidate> {
    const prompt = validatePromptText(request.prompt);
    const apiKey = this.requireApiKey();

    const realWorkspace = fs.realpathSync(path.resolve(request.workspaceDir));
    const safeInputPath = resolveConfinedPath(realWorkspace, request.inputImagePath);
    const inputMime = detectImageMimeFromFile(safeInputPath);
    if (!inputMime) {
      throw new StudioError('SECURITY_INVALID_MIME', `Invalid input image MIME: ${safeInputPath}`);
    }
    const inputBefore = sha256File(safeInputPath);

    const jobSandboxDir = this.prepareJobSandbox(realWorkspace, request.jobId);
    const inputBase64 = fs.readFileSync(safeInputPath).toString('base64');

    const candidate = await this.runGenerateContent({
      apiKey,
      jobId: request.jobId,
      jobSandboxDir,
      model: request.model ?? this.defaultModel,
      timeoutMs: request.timeoutMs ?? this.defaultTimeoutMs,
      contents: [
        {
          role: 'user',
          parts: [
            { inlineData: { data: inputBase64, mimeType: inputMime } },
            { text: prompt },
          ],
        },
      ],
      onProgress,
      signal,
    });

    const inputAfter = sha256File(safeInputPath);
    if (inputBefore.sha256 !== inputAfter.sha256) {
      throw new StudioError(
        'SECURITY_ORIGINAL_OVERWRITE',
        'Original input image SHA-256 changed during Gemini edit.',
        { before: inputBefore.sha256, after: inputAfter.sha256 },
      );
    }

    return candidate;
  }

  private resolveExplicitApiKey(): string | null {
    if (this.runtimeApiKey !== null) {
      return this.runtimeApiKey;
    }
    if (this.loggedOutExplicitly) {
      return null;
    }
    const raw = this.getApiKey();
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  private requireApiKey(): string {
    const key = this.resolveExplicitApiKey();
    if (!key) {
      throw new StudioError('AUTH_REQUIRED', 'Google Gemini credentials are not configured.');
    }
    return key;
  }

  private prepareJobSandbox(workspaceDir: string, jobId: string): string {
    const realWorkspace = fs.realpathSync(path.resolve(workspaceDir));
    const safeId = sanitizeJobId(jobId);
    const sandboxDir = resolveConfinedPath(realWorkspace, path.join('.studio-sandbox', safeId));
    fs.mkdirSync(sandboxDir, { recursive: true });
    return sandboxDir;
  }

  private async runGenerateContent(params: {
    readonly apiKey: string;
    readonly jobId: string;
    readonly jobSandboxDir: string;
    readonly model: string;
    readonly timeoutMs: number;
    readonly contents: unknown;
    readonly onProgress: (event: ProviderProgressEvent) => void;
    readonly signal: AbortSignal;
  }): Promise<GeneratedArtifactCandidate> {
    if (params.signal.aborted) {
      throw new StudioError('JOB_CANCELLED', `Job ${params.jobId} aborted before Gemini request.`);
    }

    params.onProgress({
      jobId: params.jobId,
      phase: 'starting',
      message: `Connecting to Google Gemini (${params.model})...`,
      timestamp: new Date().toISOString(),
    });

    const ac = new AbortController();
    let cancelled = false;
    let timedOut = false;

    const onExternalAbort = () => {
      cancelled = true;
      ac.abort(new Error('Cancelled by caller'));
    };
    params.signal.addEventListener('abort', onExternalAbort, { once: true });

    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      ac.abort(new Error(`Timeout after ${params.timeoutMs}ms`));
    }, params.timeoutMs);

    try {
      params.onProgress({
        jobId: params.jobId,
        phase: 'generating',
        message: 'Synthesizing image with Google Gemini...',
        timestamp: new Date().toISOString(),
      });

      const client = this.clientFactory(params.apiKey);
      const response = await client.generateContent({
        model: params.model,
        contents: params.contents,
        config: {
          responseModalities: ['TEXT', 'IMAGE'],
          abortSignal: ac.signal,
        },
      });

      if (cancelled) {
        throw new StudioError('JOB_CANCELLED', `Job ${params.jobId} was cancelled.`);
      }
      if (timedOut) {
        throw new StudioError('JOB_TIMEOUT', `Gemini request timed out after ${params.timeoutMs}ms.`);
      }

      params.onProgress({
        jobId: params.jobId,
        phase: 'finalizing',
        message: 'Validating generated Gemini image...',
        timestamp: new Date().toISOString(),
      });

      const { base64Data, revisedPrompt } = extractImageAndNotes(response);
      if (!base64Data) {
        throw new StudioError('PROVIDER_FAILURE', 'Gemini response did not contain an image payload.');
      }

      const buf = Buffer.from(base64Data, 'base64');
      const mime = assertImageMime(buf, 'gemini-output');
      const destPath = resolveConfinedPath(params.jobSandboxDir, `generated.${mimeToExtension(mime)}`);
      const tmpPath = path.join(params.jobSandboxDir, `.tmp-${crypto.randomUUID()}`);

      try {
        fs.writeFileSync(tmpPath, buf);
        fs.renameSync(tmpPath, destPath);
      } catch (err: unknown) {
        if (fs.existsSync(tmpPath)) {
          fs.rmSync(tmpPath, { force: true });
        }
        throw err;
      }

      return {
        tempFilePath: destPath,
        generationId: null,
        revisedPrompt,
      };
    } catch (err: unknown) {
      if (err instanceof StudioError) {
        throw err;
      }
      if (cancelled || params.signal.aborted) {
        throw new StudioError('JOB_CANCELLED', `Job ${params.jobId} was cancelled.`);
      }
      if (timedOut) {
        throw new StudioError('JOB_TIMEOUT', `Gemini request timed out after ${params.timeoutMs}ms.`);
      }
      const message = err instanceof Error ? err.message : 'Unknown Gemini provider failure';
      if (message.toLowerCase().includes('429') || message.toLowerCase().includes('quota')) {
        throw new StudioError('RATE_LIMIT_EXCEEDED', `Gemini rate limit exceeded: ${message}`);
      }
      throw new StudioError('PROVIDER_FAILURE', `Gemini provider failed: ${message}`);
    } finally {
      clearTimeout(timeoutTimer);
      params.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}
