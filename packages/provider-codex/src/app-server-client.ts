import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import readline from 'node:readline';
import { StudioError } from '@nando/contracts';
import { buildSanitizedEnv } from '@nando/core';
import {
  isRecord,
  readNumber,
  readString,
  type JsonRpcErrorPayload,
  type JsonRpcNotification,
} from './protocol-types.js';

export interface CodexAppServerClientOptions {
  readonly codexBin?: string;
  readonly codexArgs?: readonly string[];
  readonly extraEnv?: Record<string, string>;
  readonly sourceEnv?: NodeJS.ProcessEnv;
  readonly defaultRpcTimeoutMs?: number;
  readonly shutdownGraceMs?: number;
  readonly clientInfo?: {
    readonly name: string;
    readonly title: string;
    readonly version: string;
  };
}

export interface CodexAppServerHandshake {
  readonly codexHome: string | null;
  readonly userAgent: string | null;
}

interface PendingRpc {
  readonly method: string;
  readonly timer: NodeJS.Timeout;
  readonly resolve: (value: unknown) => void;
  readonly reject: (reason: unknown) => void;
}

export interface CodexCliConfig {
  readonly codexBin: string;
  readonly cliPrefixArgs: readonly string[];
  readonly extraEnv: Record<string, string>;
  readonly sourceEnv: NodeJS.ProcessEnv;
}

export interface CodexInstalledCheckOptions {
  readonly codexBin?: string;
  readonly cliPrefixArgs?: readonly string[];
  readonly extraEnv?: Record<string, string>;
  readonly sourceEnv?: NodeJS.ProcessEnv;
  readonly timeoutMs?: number;
}

/**
 * Verifica se o binário do Codex CLI está instalado via `codex --version` com `shell: false` e env sanitizado.
 */
export function isInstalled(options: CodexInstalledCheckOptions = {}): Promise<boolean> {
  const codexBin = options.codexBin ?? 'codex';
  const cliPrefixArgs = options.cliPrefixArgs ?? [];
  const timeoutMs = options.timeoutMs ?? 3_000;

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(codexBin, [...cliPrefixArgs, '--version'], {
        env: buildSanitizedEnv(options.extraEnv ?? {}, options.sourceEnv ?? process.env),
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch {
      resolve(false);
      return;
    }

    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // ignore
      }
      finish(false);
    }, timeoutMs);

    child.once('error', () => {
      finish(false);
    });

    child.once('close', (code) => {
      finish(code === 0);
    });
  });
}

const MAX_STDERR_BYTES = 8192;

function mapRpcErrorToStudioError(method: string, error: JsonRpcErrorPayload): StudioError {
  const lower = error.message.toLowerCase();
  if (lower.includes('rate limit') || lower.includes('quota') || lower.includes('429')) {
    return new StudioError('RATE_LIMIT_EXCEEDED', `Codex RPC "${method}" rate limited: ${error.message}`, {
      method,
      rpcCode: error.code,
    });
  }
  if (lower.includes('unauthorized') || lower.includes('auth')) {
    return new StudioError('AUTH_REQUIRED', `Codex RPC "${method}" authentication error: ${error.message}`, {
      method,
      rpcCode: error.code,
    });
  }
  return new StudioError('PROVIDER_FAILURE', `Codex RPC "${method}" failed: ${error.message}`, {
    method,
    rpcCode: error.code,
  });
}

/**
 * Cliente JSON-RPC 2.0 sobre stdio para `codex app-server --stdio` com `shell: false` e env sanitizado.
 */
export class CodexAppServerClient {
  private readonly codexBin: string;
  private readonly codexArgs: readonly string[];
  private readonly extraEnv: Record<string, string>;
  private readonly sourceEnv: NodeJS.ProcessEnv;
  private readonly defaultRpcTimeoutMs: number;
  private readonly shutdownGraceMs: number;
  private readonly clientInfo: {
    readonly name: string;
    readonly title: string;
    readonly version: string;
  };

  private child: ChildProcessWithoutNullStreams | null = null;
  private rl: readline.Interface | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, PendingRpc>();
  private readonly notificationListeners = new Set<(msg: JsonRpcNotification) => void>();
  private stderrRing = '';
  private startPromise: Promise<CodexAppServerHandshake> | null = null;
  private handshakeResult: CodexAppServerHandshake | null = null;

  constructor(options: CodexAppServerClientOptions = {}) {
    this.codexBin = options.codexBin ?? 'codex';
    this.codexArgs = options.codexArgs ?? ['app-server', '--stdio'];
    this.extraEnv = options.extraEnv ?? {};
    this.sourceEnv = options.sourceEnv ?? process.env;
    this.defaultRpcTimeoutMs = options.defaultRpcTimeoutMs ?? 20_000;
    this.shutdownGraceMs = options.shutdownGraceMs ?? 1_500;
    this.clientInfo = options.clientInfo ?? {
      name: 'nando-image-studio',
      title: 'Nando Image Studio',
      version: '0.1.0',
    };
  }

  get cliConfig(): CodexCliConfig {
    const appServerIdx = this.codexArgs.indexOf('app-server');
    const cliPrefixArgs = appServerIdx >= 0 ? this.codexArgs.slice(0, appServerIdx) : this.codexArgs;
    return {
      codexBin: this.codexBin,
      cliPrefixArgs,
      extraEnv: this.extraEnv,
      sourceEnv: this.sourceEnv,
    };
  }

  get codexHome(): string | null {
    return this.handshakeResult?.codexHome ?? null;
  }

  get isRunning(): boolean {
    return this.child !== null && !this.child.killed && this.child.exitCode === null;
  }

  async start(): Promise<CodexAppServerHandshake> {
    if (this.handshakeResult !== null && this.isRunning) {
      return this.handshakeResult;
    }
    if (this.startPromise !== null) {
      return this.startPromise;
    }

    this.startPromise = this.performStart();
    try {
      const handshake = await this.startPromise;
      this.handshakeResult = handshake;
      return handshake;
    } catch (err: unknown) {
      await this.close();
      throw err;
    } finally {
      this.startPromise = null;
    }
  }

  private async performStart(): Promise<CodexAppServerHandshake> {
    const child = spawn(this.codexBin, [...this.codexArgs], {
      env: buildSanitizedEnv(this.extraEnv, this.sourceEnv),
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    this.child = child;
    this.stderrRing = '';

    child.stderr.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8');
      this.stderrRing = (this.stderrRing + text).slice(-MAX_STDERR_BYTES);
    });

    const rl = readline.createInterface({
      input: child.stdout,
      crlfDelay: Infinity,
    });
    this.rl = rl;

    rl.on('line', (line: string) => {
      this.handleStdoutLine(line);
    });

    child.once('error', (err: Error) => {
      this.rejectAllPending(
        new StudioError('PROVIDER_FAILURE', `Codex app-server process error: ${err.message}`, {
          stderr: this.stderrRing.trim(),
        }),
      );
      this.cleanupProcessRefs();
    });

    child.once('close', (code: number | null, signal: NodeJS.Signals | null) => {
      this.rejectAllPending(
        new StudioError(
          'PROVIDER_FAILURE',
          `Codex app-server exited unexpectedly (code=${String(code)}, signal=${String(signal)}).`,
          { code, signal, stderr: this.stderrRing.trim() },
        ),
      );
      this.cleanupProcessRefs();
    });

    const initRaw = await this.sendRequestRaw('initialize', {
      clientInfo: this.clientInfo,
      capabilities: { experimentalApi: true },
    });

    this.sendNotificationRaw('initialized', {});

    const initRecord = isRecord(initRaw) ? initRaw : {};
    return {
      codexHome: readString(initRecord, 'codexHome'),
      userAgent: readString(initRecord, 'userAgent'),
    };
  }

  async request<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs?: number,
  ): Promise<T> {
    await this.start();
    const raw = await this.sendRequestRaw(method, params, timeoutMs);
    return raw as T;
  }

  notify(method: string, params: Record<string, unknown> = {}): void {
    if (!this.isRunning) {
      throw new StudioError('PROVIDER_FAILURE', 'Cannot send notification: codex app-server is not running.');
    }
    this.sendNotificationRaw(method, params);
  }

  onNotification(listener: (msg: JsonRpcNotification) => void): () => void {
    this.notificationListeners.add(listener);
    return () => {
      this.notificationListeners.delete(listener);
    };
  }

  async close(): Promise<void> {
    const child = this.child;
    const rl = this.rl;

    this.rejectAllPending(new StudioError('JOB_CANCELLED', 'Codex app-server client closed.'));

    if (rl !== null) {
      rl.close();
    }

    if (child === null || child.exitCode !== null || child.signalCode !== null) {
      this.cleanupProcessRefs();
      return;
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(forceTimer);
        this.cleanupProcessRefs();
        resolve();
      };

      const forceTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore already exited
        }
        finish();
      }, this.shutdownGraceMs);

      child.once('close', finish);

      try {
        child.stdin.end();
      } catch {
        // ignore broken pipe
      }

      try {
        child.kill('SIGTERM');
      } catch {
        finish();
      }
    });
  }

  private sendRequestRaw(
    method: string,
    params: Record<string, unknown>,
    timeoutMs = this.defaultRpcTimeoutMs,
  ): Promise<unknown> {
    const child = this.child;
    if (child === null || !this.isRunning) {
      return Promise.reject(
        new StudioError('PROVIDER_FAILURE', `Cannot send RPC "${method}": codex app-server is not running.`),
      );
    }

    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n';

    return new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(
          new StudioError('JOB_TIMEOUT', `Codex RPC "${method}" timed out after ${timeoutMs}ms.`, {
            method,
            timeoutMs,
          }),
        );
      }, timeoutMs);

      this.pending.set(id, { method, timer, resolve, reject });

      child.stdin.write(payload, (err) => {
        if (err) {
          const entry = this.pending.get(id);
          if (entry) {
            clearTimeout(entry.timer);
            this.pending.delete(id);
          }
          reject(
            new StudioError('PROVIDER_FAILURE', `Failed to write RPC "${method}" to stdin: ${err.message}`, {
              method,
            }),
          );
        }
      });
    });
  }

  private sendNotificationRaw(method: string, params: Record<string, unknown>): void {
    const child = this.child;
    if (child === null || !this.isRunning) {
      return;
    }
    const payload = JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n';
    child.stdin.write(payload);
  }

  private handleStdoutLine(line: string): void {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      return;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return;
    }

    if (!isRecord(parsed)) {
      return;
    }

    const id = readNumber(parsed, 'id');
    if (id !== null && this.pending.has(id)) {
      const entry = this.pending.get(id);
      if (!entry) return;
      this.pending.delete(id);
      clearTimeout(entry.timer);

      if (isRecord(parsed.error)) {
        const errCode = readNumber(parsed.error, 'code') ?? -32000;
        const errMsg = readString(parsed.error, 'message') ?? 'Unknown JSON-RPC error';
        entry.reject(
          mapRpcErrorToStudioError(entry.method, {
            code: errCode,
            message: errMsg,
            data: parsed.error.data,
          }),
        );
      } else {
        entry.resolve(parsed.result ?? {});
      }
      return;
    }

    const method = readString(parsed, 'method');
    if (method !== null) {
      const params = isRecord(parsed.params) ? parsed.params : undefined;
      const notification: JsonRpcNotification =
        params !== undefined ? { method, params } : { method };
      for (const listener of this.notificationListeners) {
        listener(notification);
      }
    }
  }

  private rejectAllPending(error: StudioError): void {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.reject(error);
    }
  }

  private cleanupProcessRefs(): void {
    this.child = null;
    this.rl = null;
    this.handshakeResult = null;
  }
}
