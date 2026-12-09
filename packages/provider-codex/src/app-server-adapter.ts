import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
  type RateLimitSummary,
} from '@nando/contracts';
import {
  assertImageMime,
  buildSanitizedEnv,
  detectImageMimeFromFile,
  resolveConfinedPath,
  sha256File,
} from '@nando/core';
import {
  CodexAppServerClient,
  isInstalled as checkCodexInstalled,
  type CodexAppServerClientOptions,
} from './app-server-client.js';
import { mapAccountStatus, mapModelsList, mapRateLimitsSnapshot } from './mappers.js';
import { isRecord, readBoolean, readString } from './protocol-types.js';

export interface CodexAppServerAdapterOptions {
  readonly client?: CodexAppServerClient;
  readonly clientOptions?: CodexAppServerClientOptions;
  readonly onRateLimitsUpdated?: (summary: RateLimitSummary) => void;
  readonly codexHomeFallback?: string;
}

const FORBIDDEN_COMMAND_PATTERN =
  /(scripts\/image_gen\.py|OPENAI_API_KEY|CODEX_API_KEY|api\.openai\.com\/v1\/images)/i;

const DEFAULT_TURN_TIMEOUT_MS = 120_000;
const DEFAULT_AUTH_TIMEOUT_MS = 120_000;
const DEFAULT_LOGOUT_TIMEOUT_MS = 15_000;
const AUTH_URL_PATTERN = /https:\/\/[^\s"'<>]+/i;

function extractAuthUrl(output: string): string | null {
  const match = AUTH_URL_PATTERN.exec(output);
  return match ? match[0] : null;
}

function sanitizeJobId(jobId: string): string {
  const cleaned = jobId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  return cleaned.length > 0 ? cleaned : crypto.randomUUID();
}

function mimeToExtension(mime: ImageMimeType): string {
  if (mime === 'image/png') return 'png';
  if (mime === 'image/jpeg') return 'jpg';
  return 'webp';
}

function isConfinedWithinAny(roots: readonly string[], candidatePath: string): string | null {
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    try {
      return resolveConfinedPath(root, candidatePath);
    } catch {
      // try next allowed root
    }
  }
  return null;
}

interface CapturedImageItem {
  readonly savedPath: string | null;
  readonly resultBase64: string | null;
  readonly generationId: string | null;
  readonly revisedPrompt: string | null;
  readonly status: string;
  readonly failure: string | null;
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

  async isInstalled(): Promise<boolean> {
    const cfg = this.client.cliConfig;
    return checkCodexInstalled({
      codexBin: cfg.codexBin,
      cliPrefixArgs: cfg.cliPrefixArgs,
      extraEnv: cfg.extraEnv,
      sourceEnv: cfg.sourceEnv,
      timeoutMs: 3_000,
    });
  }

  async startAuth(_input?: ProviderAuthStartInput): Promise<ProviderAuthActionResult> {
    const installed = await this.isInstalled();
    if (!installed) {
      throw new StudioError('PROVIDER_FAILURE', 'Codex CLI is not installed on this machine.');
    }

    const result = await this.runCliCommand(['login'], DEFAULT_AUTH_TIMEOUT_MS);
    const authUrl = extractAuthUrl(`${result.stdout}\n${result.stderr}`);

    if (result.code !== 0) {
      throw new StudioError(
        'PROVIDER_FAILURE',
        `Codex login exited with code ${String(result.code)}.`,
      );
    }

    await this.close();
    const account = await this.getAccountStatus();

    return {
      providerId: this.providerId,
      installed: true,
      account,
      authUrl,
      message: account.authenticated
        ? 'Authenticated with ChatGPT via Codex OAuth.'
        : 'Codex login completed; authentication is pending.',
    };
  }

  async logout(): Promise<ProviderAuthActionResult> {
    const installed = await this.isInstalled();
    if (!installed) {
      return {
        providerId: this.providerId,
        installed: false,
        account: {
          authenticated: false,
          authMode: 'unauthenticated',
          planType: null,
          rateLimits: null,
        },
        authUrl: null,
        message: 'Codex CLI is not installed.',
      };
    }

    const result = await this.runCliCommand(['logout'], DEFAULT_LOGOUT_TIMEOUT_MS);
    if (result.code !== 0) {
      throw new StudioError(
        'PROVIDER_FAILURE',
        `Codex logout exited with code ${String(result.code)}.`,
      );
    }

    await this.close();

    let account: AccountStatus;
    try {
      account = await this.getAccountStatus();
    } catch {
      account = {
        authenticated: false,
        authMode: 'unauthenticated',
        planType: null,
        rateLimits: null,
      };
    }

    return {
      providerId: this.providerId,
      installed: true,
      account,
      authUrl: null,
      message: 'Disconnected from ChatGPT (Codex OAuth).',
    };
  }

  private runCliCommand(
    subArgs: readonly string[],
    timeoutMs: number,
  ): Promise<{ readonly code: number | null; readonly stdout: string; readonly stderr: string }> {
    const cfg = this.client.cliConfig;

    return new Promise((resolve, reject) => {
      let settled = false;
      let stdout = '';
      let stderr = '';

      let child: ReturnType<typeof spawn>;
      try {
        child = spawn(cfg.codexBin, [...cfg.cliPrefixArgs, ...subArgs], {
          env: buildSanitizedEnv(cfg.extraEnv, cfg.sourceEnv),
          shell: false,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
      } catch (err: unknown) {
        reject(
          new StudioError(
            'PROVIDER_FAILURE',
            `Failed to spawn Codex CLI: ${err instanceof Error ? err.message : 'unknown error'}`,
          ),
        );
        return;
      }

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
        reject(
          new StudioError(
            'JOB_TIMEOUT',
            `Codex CLI "${subArgs.join(' ')}" timed out after ${timeoutMs}ms.`,
          ),
        );
      }, timeoutMs);

      child.stdout?.on('data', (chunk: Buffer) => {
        stdout = (stdout + chunk.toString('utf8')).slice(-8192);
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString('utf8')).slice(-8192);
      });

      child.once('error', (err: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new StudioError('PROVIDER_FAILURE', `Codex CLI process error: ${err.message}`));
      });

      child.once('close', (code: number | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve({ code, stdout, stderr });
      });
    });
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
    request: ImageGenerationRequest,
    onProgress: (event: ProviderProgressEvent) => void,
    signal: AbortSignal,
  ): Promise<GeneratedArtifactCandidate> {
    const prompt = validatePromptText(request.prompt);
    await this.assertReadyForChatgptImageTurn();

    const jobSandboxDir = this.prepareJobSandbox(request.workspaceDir, request.jobId);
    const instruction = request.transparentBackground
      ? `${prompt}\n\nUse your built-in image_gen tool directly with a transparent background. Do not run shell scripts.`
      : `${prompt}\n\nUse your built-in image_gen tool directly. Do not run shell scripts.`;

    return this.executeImageTurn({
      jobId: request.jobId,
      jobSandboxDir,
      model: request.model,
      timeoutMs: request.timeoutMs ?? DEFAULT_TURN_TIMEOUT_MS,
      input: [{ type: 'text', text: instruction, text_elements: [] }],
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
    const realWorkspace = fs.realpathSync(path.resolve(request.workspaceDir));
    const safeInputPath = resolveConfinedPath(realWorkspace, request.inputImagePath);

    const mime = detectImageMimeFromFile(safeInputPath);
    if (!mime) {
      throw new StudioError('SECURITY_INVALID_MIME', `Invalid input image MIME: ${safeInputPath}`);
    }
    const inputBefore = sha256File(safeInputPath);

    await this.assertReadyForChatgptImageTurn();
    const jobSandboxDir = this.prepareJobSandbox(realWorkspace, request.jobId);

    const instruction = `${prompt}\n\nEdit the attached image using your built-in image_gen tool directly. Do not modify the original file or run shell scripts.`;

    const candidate = await this.executeImageTurn({
      jobId: request.jobId,
      jobSandboxDir,
      model: request.model,
      timeoutMs: request.timeoutMs ?? DEFAULT_TURN_TIMEOUT_MS,
      input: [
        { type: 'localImage', path: safeInputPath },
        { type: 'text', text: instruction, text_elements: [] },
      ],
      onProgress,
      signal,
    });

    const inputAfter = sha256File(safeInputPath);
    if (inputBefore.sha256 !== inputAfter.sha256) {
      throw new StudioError(
        'SECURITY_ORIGINAL_OVERWRITE',
        'Original input image SHA-256 changed during AI edit.',
        { before: inputBefore.sha256, after: inputAfter.sha256 },
      );
    }

    return candidate;
  }

  private async assertReadyForChatgptImageTurn(): Promise<void> {
    const status = await this.getAccountStatus();
    if (!status.authenticated) {
      throw new StudioError('AUTH_REQUIRED', 'ChatGPT authentication via codex login is required.');
    }
    if (status.authMode !== 'chatgpt_individual') {
      throw new StudioError(
        'AUTH_FORBIDDEN_FALLBACK',
        'Only individual ChatGPT authentication is permitted; API key fallback is forbidden.',
        { authMode: status.authMode },
      );
    }
    if (status.rateLimits && status.rateLimits.ordinaryUsageAllowed === false) {
      throw new StudioError('RATE_LIMIT_EXCEEDED', 'ChatGPT ordinary usage quota is currently exhausted.');
    }

    const caps = await this.getCapabilities();
    if (!caps.imageGeneration) {
      throw new StudioError('CAPABILITY_UNSUPPORTED', 'Codex app-server reported imageGeneration=false.');
    }
  }

  private prepareJobSandbox(workspaceDir: string, jobId: string): string {
    const realWorkspace = fs.realpathSync(path.resolve(workspaceDir));
    const safeId = sanitizeJobId(jobId);
    const sandboxDir = resolveConfinedPath(realWorkspace, path.join('.studio-sandbox', safeId));
    fs.mkdirSync(sandboxDir, { recursive: true });
    return sandboxDir;
  }

  private async executeImageTurn(params: {
    readonly jobId: string;
    readonly jobSandboxDir: string;
    readonly model?: string;
    readonly timeoutMs: number;
    readonly input: readonly Record<string, unknown>[];
    readonly onProgress: (event: ProviderProgressEvent) => void;
    readonly signal: AbortSignal;
  }): Promise<GeneratedArtifactCandidate> {
    if (params.signal.aborted) {
      throw new StudioError('JOB_CANCELLED', 'Job aborted before starting Codex turn.');
    }

    params.onProgress({
      jobId: params.jobId,
      phase: 'starting',
      message: 'Starting Codex app-server thread...',
      timestamp: new Date().toISOString(),
    });

    const threadRes = await this.client.request<unknown>('thread/start', {
      cwd: params.jobSandboxDir,
      sandbox: 'workspace-write',
      approvalPolicy: 'never',
      ephemeral: true,
      ...(params.model ? { model: params.model } : {}),
    });

    const threadRecord = isRecord(threadRes) && isRecord(threadRes.thread) ? threadRes.thread : null;
    const threadId = threadRecord ? readString(threadRecord, 'id') : null;
    if (!threadId) {
      throw new StudioError('PROVIDER_FAILURE', 'Codex thread/start did not return a thread id.');
    }

    let turnId: string | null = null;
    let capturedImage: CapturedImageItem | null = null;
    let settled = false;

    return new Promise<GeneratedArtifactCandidate>((resolve, reject) => {
      let timeoutHandle: NodeJS.Timeout | null = null;

      const cleanup = () => {
        if (timeoutHandle !== null) {
          clearTimeout(timeoutHandle);
          timeoutHandle = null;
        }
        unsubscribe();
        params.signal.removeEventListener('abort', onAbort);
      };

      const fail = (err: unknown) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const succeed = (candidate: GeneratedArtifactCandidate) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(candidate);
      };

      const sendInterruptSafe = () => {
        if (turnId !== null && this.client.isRunning) {
          void this.client.request('turn/interrupt', { threadId, turnId }, 5_000).catch(() => {});
        }
      };

      const onAbort = () => {
        sendInterruptSafe();
        fail(new StudioError('JOB_CANCELLED', `Job ${params.jobId} was cancelled.`));
      };

      params.signal.addEventListener('abort', onAbort, { once: true });

      timeoutHandle = setTimeout(() => {
        sendInterruptSafe();
        fail(new StudioError('JOB_TIMEOUT', `Codex turn timed out after ${params.timeoutMs}ms.`));
      }, params.timeoutMs);

      const unsubscribe = this.client.onNotification((notification) => {
        const nParams = notification.params ?? {};

        if (notification.method === 'account/rateLimits/updated') {
          const summary = mapRateLimitsSnapshot(nParams);
          if (summary && this.onRateLimitsUpdated) {
            this.onRateLimitsUpdated(summary);
          }
          return;
        }

        if (notification.method === 'turn/started') {
          params.onProgress({
            jobId: params.jobId,
            phase: 'generating',
            message: 'Codex turn started...',
            timestamp: new Date().toISOString(),
          });
          return;
        }

        if (notification.method === 'item/started' || notification.method === 'item/completed') {
          const item = isRecord(nParams.item) ? nParams.item : null;
          if (!item) return;

          const itemType = readString(item, 'type');

          if (itemType === 'commandExecution') {
            const cmd = readString(item, 'command') ?? '';
            if (FORBIDDEN_COMMAND_PATTERN.test(cmd)) {
              sendInterruptSafe();
              fail(
                new StudioError(
                  'AUTH_FORBIDDEN_FALLBACK',
                  'Blocked forbidden fallback command execution during image generation.',
                  { command: cmd },
                ),
              );
              return;
            }
          }

          if (itemType === 'imageGeneration') {
            if (notification.method === 'item/started') {
              params.onProgress({
                jobId: params.jobId,
                phase: 'generating',
                message: 'Generating image via Codex built-in image_gen...',
                timestamp: new Date().toISOString(),
              });
            } else {
              const failureObj = isRecord(item.failure) ? readString(item.failure, 'message') : readString(item, 'failure');
              capturedImage = {
                savedPath: readString(item, 'savedPath'),
                resultBase64: readString(item, 'result'),
                generationId: readString(item, 'generationId'),
                revisedPrompt: readString(item, 'revisedPrompt'),
                status: readString(item, 'status') ?? 'unknown',
                failure: failureObj,
              };
              params.onProgress({
                jobId: params.jobId,
                phase: 'finalizing',
                message: 'Validating generated image artifact...',
                timestamp: new Date().toISOString(),
              });
            }
          }
          return;
        }

        if (notification.method === 'turn/completed') {
          const turnObj = isRecord(nParams.turn) ? nParams.turn : null;
          const completedTurnId = turnObj ? readString(turnObj, 'id') : null;
          if (turnId !== null && completedTurnId !== null && completedTurnId !== turnId) {
            return;
          }

          const turnStatus = turnObj ? readString(turnObj, 'status') : null;
          if (turnStatus === 'interrupted') {
            fail(new StudioError('JOB_CANCELLED', 'Codex turn was interrupted.'));
            return;
          }
          if (turnStatus === 'failed') {
            fail(new StudioError('PROVIDER_FAILURE', 'Codex turn completed with status=failed.'));
            return;
          }

          try {
            const candidate = this.materializeArtifact(params.jobSandboxDir, capturedImage);
            succeed(candidate);
          } catch (err: unknown) {
            fail(err);
          }
        }
      });

      this.client
        .request<unknown>('turn/start', {
          threadId,
          input: params.input,
        })
        .then((turnRes) => {
          const turnRecord = isRecord(turnRes) && isRecord(turnRes.turn) ? turnRes.turn : null;
          const startedId = turnRecord ? readString(turnRecord, 'id') : null;
          if (!startedId) {
            fail(new StudioError('PROVIDER_FAILURE', 'Codex turn/start did not return a turn id.'));
            return;
          }
          turnId = startedId;
        })
        .catch((err: unknown) => {
          fail(err);
        });
    });
  }

  private materializeArtifact(
    jobSandboxDir: string,
    captured: CapturedImageItem | null,
  ): GeneratedArtifactCandidate {
    if (!captured) {
      throw new StudioError('PROVIDER_FAILURE', 'Codex turn completed without an imageGeneration item.');
    }

    if (captured.failure) {
      throw new StudioError('PROVIDER_FAILURE', `Codex image generation failed: ${captured.failure}`);
    }

    if (captured.savedPath) {
      const allowedRoots = this.getAllowedGeneratedRoots(jobSandboxDir);
      const safeSavedPath = isConfinedWithinAny(allowedRoots, captured.savedPath);
      if (!safeSavedPath) {
        throw new StudioError(
          'SECURITY_PATH_ISOLATION',
          `Generated savedPath escapes allowed Codex/sandbox roots: ${captured.savedPath}`,
          { savedPath: captured.savedPath },
        );
      }

      const mime = detectImageMimeFromFile(safeSavedPath);
      if (!mime) {
        throw new StudioError('SECURITY_INVALID_MIME', `Generated file has invalid MIME: ${safeSavedPath}`);
      }

      const ext = mimeToExtension(mime);
      const destPath = resolveConfinedPath(jobSandboxDir, `generated.${ext}`);
      fs.copyFileSync(safeSavedPath, destPath);

      return {
        tempFilePath: destPath,
        generationId: captured.generationId,
        revisedPrompt: captured.revisedPrompt,
      };
    }

    if (captured.resultBase64) {
      const buf = Buffer.from(captured.resultBase64, 'base64');
      const mime = assertImageMime(buf, 'codex-inline-image');
      const ext = mimeToExtension(mime);
      const destPath = resolveConfinedPath(jobSandboxDir, `generated.${ext}`);
      fs.writeFileSync(destPath, buf);

      return {
        tempFilePath: destPath,
        generationId: captured.generationId,
        revisedPrompt: captured.revisedPrompt,
      };
    }

    throw new StudioError('PROVIDER_FAILURE', 'Codex imageGeneration item had neither savedPath nor inline result.');
  }

  private getAllowedGeneratedRoots(jobSandboxDir: string): readonly string[] {
    const roots: string[] = [jobSandboxDir];
    const codexHome =
      this.client.codexHome ??
      this.codexHomeFallback ??
      process.env.CODEX_HOME ??
      path.join(os.homedir(), '.codex');
    if (codexHome.length > 0) {
      roots.push(path.resolve(codexHome));
    }
    return roots;
  }
}

export { mapRateLimitsSnapshot };
