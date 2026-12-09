#!/usr/bin/env node
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SharpPipeline, WorkspaceArtifactStore, buildSanitizedEnv } from '@nando/core';
import { CodexAppServerAdapter } from '@nando/provider-codex';
import { GeminiImageProviderAdapter } from '@nando/provider-gemini';
import { SseEventBus } from './jobs/index.js';
import { ProviderRegistry } from './providers/provider-registry.js';
import { createStudioServer, type StudioServerHandle } from './server.js';

export interface CliOptions {
  readonly workspaceDir: string;
  readonly port: number;
  readonly webDistDir?: string;
  readonly noOpen: boolean;
  readonly sidecar: boolean;
  readonly codexBin: string;
}

export function parseCliArgs(argv: readonly string[]): CliOptions {
  let workspaceDir = path.join(os.homedir(), '.nando-image-studio');
  let port = 0;
  let webDistDir: string | undefined;
  let noOpen = false;
  let sidecar = false;
  let codexBin = 'codex';

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--no-open') {
      noOpen = true;
      continue;
    }
    if (arg === '--sidecar') {
      sidecar = true;
      noOpen = true;
      continue;
    }
    const next = argv[i + 1];
    if (arg === '--workspace' && next !== undefined) {
      workspaceDir = path.resolve(next);
      i += 1;
    } else if (arg === '--port' && next !== undefined) {
      const parsed = Number.parseInt(next, 10);
      if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 65535) {
        port = parsed;
      }
      i += 1;
    } else if (arg === '--web-dist' && next !== undefined) {
      webDistDir = path.resolve(next);
      i += 1;
    } else if (arg === '--codex-bin' && next !== undefined) {
      codexBin = next;
      i += 1;
    }
  }

  return {
    workspaceDir,
    port,
    webDistDir,
    noOpen,
    sidecar,
    codexBin,
  };
}

export function openBrowserLocal(url: string): void {
  const platform = process.platform;
  const cmd = platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(cmd, [url], {
    env: buildSanitizedEnv(),
    shell: false,
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
}

export async function runCli(argv: readonly string[] = process.argv.slice(2)): Promise<StudioServerHandle> {
  const options = parseCliArgs(argv);
  const store = new WorkspaceArtifactStore(options.workspaceDir);
  const processor = new SharpPipeline({ rootDir: store.rootDir });
  const eventBus = new SseEventBus();

  const codexProvider = new CodexAppServerAdapter({
    clientOptions: { codexBin: options.codexBin },
    onRateLimitsUpdated: (rateLimits) => {
      eventBus.emit({
        type: 'account.rateLimits.updated',
        rateLimits,
        timestamp: new Date().toISOString(),
      });
    },
  });

  const geminiProvider = new GeminiImageProviderAdapter({
    getApiKey: () => process.env.NANDO_GEMINI_API_KEY ?? null,
  });

  const providerRegistry = new ProviderRegistry();
  providerRegistry.register({
    id: codexProvider.providerId,
    displayName: 'ChatGPT (Codex OAuth)',
    adapter: codexProvider,
  });
  providerRegistry.register({
    id: geminiProvider.providerId,
    displayName: 'Google Gemini / Imagen',
    adapter: geminiProvider,
  });

  const handle = await createStudioServer({
    port: options.port,
    store,
    processor,
    providerRegistry,
    eventBus,
    webDistDir: options.webDistDir,
  });

  if (options.sidecar) {
    process.stdout.write(
      JSON.stringify({
        event: 'sidecar.ready',
        baseUrl: handle.baseUrl,
        port: handle.port,
        token: handle.token,
        workspaceDir: store.rootDir,
        version: '1.0.0',
      }) + '\n',
    );
  } else {
    const launchUrl = `${handle.baseUrl}/#token=${handle.token}`;
    process.stdout.write(`Nando Image Studio running at ${launchUrl}\n`);
    process.stdout.write(`Workspace: ${store.rootDir}\n`);

    if (!options.noOpen) {
      openBrowserLocal(launchUrl);
    }
  }

  const shutdown = async () => {
    await handle.close();
    await codexProvider.close();
    store.close();
    process.exit(0);
  };

  process.once('SIGINT', () => {
    void shutdown();
  });
  process.once('SIGTERM', () => {
    void shutdown();
  });

  return handle;
}

const currentFile = fileURLToPath(import.meta.url);
const entryFile = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (entryFile === currentFile) {
  void runCli();
}
