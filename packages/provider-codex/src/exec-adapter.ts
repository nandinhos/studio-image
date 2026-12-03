import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import {
  StudioError,
  validatePromptText,
  type AccountStatus,
  type GeneratedArtifactCandidate,
  type IImageProviderAdapter,
  type ImageEditRequest,
  type ImageGenerationRequest,
  type ImageMimeType,
  type ProviderCapabilities,
  type ProviderModelInfo,
  type ProviderProgressEvent,
} from '@nando/contracts';
import {
  assertImageMime,
  buildSanitizedEnv,
  detectImageMimeFromFile,
  resolveConfinedPath,
  sha256File,
} from '@nando/core';
import { isRecord, readString } from './protocol-types.js';

export interface CodexExecAdapterOptions {
  readonly codexBin?: string;
  readonly codexPreArgs?: readonly string[];
  readonly extraEnv?: Record<string, string>;
  readonly sourceEnv?: NodeJS.ProcessEnv;
  readonly codexHome?: string;
  readonly defaultTimeoutMs?: number;
}

const FORBIDDEN_COMMAND_PATTERN =
  /(scripts\/image_gen\.py|OPENAI_API_KEY|CODEX_API_KEY|api\.openai\.com\/v1\/images)/i;

const DEFAULT_EXEC_TIMEOUT_MS = 120_000;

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
      // try next root
    }
  }
  return null;
}

/**
 * Adapter fallback explícito baseado em `codex exec --json`, com `shell: false` e env sanitizado.
 */
export class CodexExecAdapter implements IImageProviderAdapter {
  readonly providerId = 'codex-exec';

  private readonly codexBin: string;
  private readonly codexPreArgs: readonly string[];
  private readonly extraEnv: Record<string, string>;
  private readonly sourceEnv: NodeJS.ProcessEnv;
  private readonly codexHome: string;
  private readonly defaultTimeoutMs: number;

  constructor(options: CodexExecAdapterOptions = {}) {
    this.codexBin = options.codexBin ?? 'codex';
    this.codexPreArgs = options.codexPreArgs ?? [];
    this.extraEnv = options.extraEnv ?? {};
    this.sourceEnv = options.sourceEnv ?? process.env;
    this.codexHome =
      options.codexHome ??
      this.sourceEnv.CODEX_HOME ??
      path.join(os.homedir(), '.codex');
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? DEFAULT_EXEC_TIMEOUT_MS;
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
    const result = await this.runLoginStatus();
    const combined = `${result.stdout}\n${result.stderr}`.toLowerCase();

    if (combined.includes('logged in using chatgpt')) {
      return {
        authenticated: true,
        authMode: 'chatgpt_individual',
        planType: null,
        rateLimits: null,
      };
    }

    if (combined.includes('api key')) {
      return {
        authenticated: true,
        authMode: 'byok_api_key',
        planType: null,
        rateLimits: null,
      };
    }

    return {
      authenticated: false,
      authMode: 'unauthenticated',
      planType: null,
      rateLimits: null,
    };
  }

  async listModels(): Promise<readonly ProviderModelInfo[]> {
    return [];
  }

  async generate(
    request: ImageGenerationRequest,
    onProgress: (event: ProviderProgressEvent) => void,
    signal: AbortSignal,
  ): Promise<GeneratedArtifactCandidate> {
    const prompt = validatePromptText(request.prompt);
    await this.assertChatgptAuth();

    const jobSandboxDir = this.prepareJobSandbox(request.workspaceDir, request.jobId);
    const instruction = request.transparentBackground
      ? `${prompt}\n\nUse your built-in image_gen tool directly with a transparent background. Do not run shell scripts.`
      : `${prompt}\n\nUse your built-in image_gen tool directly. Do not run shell scripts.`;

    return this.runExecTurn({
      jobId: request.jobId,
      jobSandboxDir,
      prompt: instruction,
      inputImages: [],
      model: request.model,
      timeoutMs: request.timeoutMs ?? this.defaultTimeoutMs,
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

    await this.assertChatgptAuth();
    const jobSandboxDir = this.prepareJobSandbox(realWorkspace, request.jobId);
    const instruction = `${prompt}\n\nEdit the attached image using your built-in image_gen tool directly. Do not modify the original file or run shell scripts.`;

    const candidate = await this.runExecTurn({
      jobId: request.jobId,
      jobSandboxDir,
      prompt: instruction,
      inputImages: [safeInputPath],
      model: request.model,
      timeoutMs: request.timeoutMs ?? this.defaultTimeoutMs,
      onProgress,
      signal,
    });

    const inputAfter = sha256File(safeInputPath);
    if (inputBefore.sha256 !== inputAfter.sha256) {
      throw new StudioError(
        'SECURITY_ORIGINAL_OVERWRITE',
        'Original input image SHA-256 changed during codex exec edit.',
        { before: inputBefore.sha256, after: inputAfter.sha256 },
      );
    }

    return candidate;
  }

  private async assertChatgptAuth(): Promise<void> {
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
  }

  private prepareJobSandbox(workspaceDir: string, jobId: string): string {
    const realWorkspace = fs.realpathSync(path.resolve(workspaceDir));
    const safeId = sanitizeJobId(jobId);
    const sandboxDir = resolveConfinedPath(realWorkspace, path.join('.studio-sandbox', safeId));
    fs.mkdirSync(sandboxDir, { recursive: true });
    return sandboxDir;
  }

  private runLoginStatus(): Promise<{ readonly stdout: string; readonly stderr: string }> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.codexBin, [...this.codexPreArgs, 'login', 'status'], {
        env: buildSanitizedEnv(this.extraEnv, this.sourceEnv),
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });

      const outChunks: Buffer[] = [];
      const errChunks: Buffer[] = [];
      child.stdout.on('data', (chunk: Buffer) => outChunks.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => errChunks.push(chunk));

      child.once('error', (err: Error) => {
        reject(new StudioError('PROVIDER_FAILURE', `Failed to run codex login status: ${err.message}`));
      });

      child.once('close', () => {
        resolve({
          stdout: Buffer.concat(outChunks).toString('utf8'),
          stderr: Buffer.concat(errChunks).toString('utf8'),
        });
      });
    });
  }

  private async runExecTurn(params: {
    readonly jobId: string;
    readonly jobSandboxDir: string;
    readonly prompt: string;
    readonly inputImages: readonly string[];
    readonly model?: string;
    readonly timeoutMs: number;
    readonly onProgress: (event: ProviderProgressEvent) => void;
    readonly signal: AbortSignal;
  }): Promise<GeneratedArtifactCandidate> {
    if (params.signal.aborted) {
      throw new StudioError('JOB_CANCELLED', 'Job aborted before spawning codex exec.');
    }

    params.onProgress({
      jobId: params.jobId,
      phase: 'starting',
      message: 'Starting codex exec fallback...',
      timestamp: new Date().toISOString(),
    });

    const args = [
      ...this.codexPreArgs,
      'exec',
      '--skip-git-repo-check',
      '--ephemeral',
      '-s',
      'workspace-write',
      '-C',
      params.jobSandboxDir,
      '--json',
    ];
    if (params.model) {
      args.push('-m', params.model);
    }
    for (const img of params.inputImages) {
      args.push('-i', img);
    }
    args.push(params.prompt);

    const child = spawn(this.codexBin, args, {
      cwd: params.jobSandboxDir,
      env: buildSanitizedEnv(this.extraEnv, this.sourceEnv),
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let cancelled = false;
    let timedOut = false;
    let forbiddenError: StudioError | null = null;
    let forceKillTimer: NodeJS.Timeout | null = null;
    let capturedSavedPath: string | null = null;
    let capturedResultBase64: string | null = null;
    let capturedGenerationId: string | null = null;
    let capturedRevisedPrompt: string | null = null;
    let stderrText = '';

    const terminateChild = () => {
      if (!child.killed && child.exitCode === null) {
        try {
          child.kill('SIGTERM');
        } catch {
          // ignore
        }
        forceKillTimer = setTimeout(() => {
          try {
            child.kill('SIGKILL');
          } catch {
            // ignore
          }
        }, 1_000);
      }
    };

    const onAbort = () => {
      cancelled = true;
      terminateChild();
    };

    params.signal.addEventListener('abort', onAbort, { once: true });

    const timeoutTimer = setTimeout(() => {
      timedOut = true;
      terminateChild();
    }, params.timeoutMs);

    child.stderr.on('data', (chunk: Buffer) => {
      stderrText = (stderrText + chunk.toString('utf8')).slice(-8192);
    });

    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });

    try {
      for await (const line of rl) {
        const trimmed = line.trim();
        if (trimmed.length === 0) continue;

        let parsed: unknown;
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          continue;
        }
        if (!isRecord(parsed)) continue;

        const eventType = readString(parsed, 'type') ?? '';
        if (eventType === 'turn.started') {
          params.onProgress({
            jobId: params.jobId,
            phase: 'generating',
            message: 'Codex exec turn started...',
            timestamp: new Date().toISOString(),
          });
          continue;
        }

        const item = isRecord(parsed.item) ? parsed.item : null;
        if (!item) continue;

        const itemType = readString(item, 'type') ?? '';
        if (itemType === 'command_execution' || itemType === 'commandExecution') {
          const cmd = readString(item, 'command') ?? '';
          if (FORBIDDEN_COMMAND_PATTERN.test(cmd)) {
            forbiddenError = new StudioError(
              'AUTH_FORBIDDEN_FALLBACK',
              'Blocked forbidden fallback command execution in codex exec.',
              { command: cmd },
            );
            terminateChild();
            break;
          }
        }

        if (itemType === 'image_generation' || itemType === 'imageGeneration') {
          capturedSavedPath = readString(item, 'savedPath') ?? capturedSavedPath;
          capturedResultBase64 = readString(item, 'result') ?? capturedResultBase64;
          capturedGenerationId = readString(item, 'generationId') ?? capturedGenerationId;
          capturedRevisedPrompt = readString(item, 'revisedPrompt') ?? capturedRevisedPrompt;
          params.onProgress({
            jobId: params.jobId,
            phase: 'finalizing',
            message: 'Validating codex exec image output...',
            timestamp: new Date().toISOString(),
          });
        }
      }

      const exitCode = await new Promise<number | null>((resolve, reject) => {
        child.once('error', (err) => reject(err));
        if (child.exitCode !== null) {
          resolve(child.exitCode);
          return;
        }
        child.once('close', (code) => resolve(code));
      });

      if (forbiddenError !== null) {
        throw forbiddenError;
      }
      if (cancelled) {
        throw new StudioError('JOB_CANCELLED', `Job ${params.jobId} was cancelled.`);
      }
      if (timedOut) {
        throw new StudioError('JOB_TIMEOUT', `codex exec timed out after ${params.timeoutMs}ms.`);
      }
      if (exitCode !== 0 && !capturedSavedPath && !capturedResultBase64) {
        throw new StudioError('PROVIDER_FAILURE', `codex exec exited with code ${String(exitCode)}.`, {
          stderr: stderrText.trim(),
        });
      }

      if (capturedSavedPath) {
        const safePath = isConfinedWithinAny([params.jobSandboxDir, path.resolve(this.codexHome)], capturedSavedPath);
        if (!safePath) {
          throw new StudioError(
            'SECURITY_PATH_ISOLATION',
            `Generated savedPath escapes allowed roots: ${capturedSavedPath}`,
          );
        }
        const mime = detectImageMimeFromFile(safePath);
        if (!mime) {
          throw new StudioError('SECURITY_INVALID_MIME', `Invalid MIME at ${safePath}`);
        }
        const destPath = resolveConfinedPath(params.jobSandboxDir, `generated.${mimeToExtension(mime)}`);
        fs.copyFileSync(safePath, destPath);
        return {
          tempFilePath: destPath,
          generationId: capturedGenerationId,
          revisedPrompt: capturedRevisedPrompt,
        };
      }

      if (capturedResultBase64) {
        const buf = Buffer.from(capturedResultBase64, 'base64');
        const mime = assertImageMime(buf, 'codex-exec-inline');
        const destPath = resolveConfinedPath(params.jobSandboxDir, `generated.${mimeToExtension(mime)}`);
        fs.writeFileSync(destPath, buf);
        return {
          tempFilePath: destPath,
          generationId: capturedGenerationId,
          revisedPrompt: capturedRevisedPrompt,
        };
      }

      throw new StudioError('PROVIDER_FAILURE', 'codex exec completed without generating an image artifact.');
    } finally {
      clearTimeout(timeoutTimer);
      if (forceKillTimer !== null) {
        clearTimeout(forceKillTimer);
      }
      params.signal.removeEventListener('abort', onAbort);
      rl.close();
    }
  }
}
