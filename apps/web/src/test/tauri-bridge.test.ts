import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isStudioError } from '@nando/contracts';
import { TauriBridgeTransport, type SidecarStatusPayload } from '../index.js';

describe('@nando/web: TauriBridgeTransport', () => {
  it('polls get_sidecar_status until ready and forwards HTTP calls with Bearer token', async () => {
    let calls = 0;
    let capturedAuth = '';

    const bridge = new TauriBridgeTransport({
      pollIntervalMs: 10,
      readyTimeoutMs: 1_000,
      invokeImpl: async <T,>(cmd: string): Promise<T> => {
        assert.equal(cmd, 'get_sidecar_status');
        calls += 1;
        const payload: SidecarStatusPayload =
          calls < 2
            ? {
                ready: false,
                baseUrl: null,
                port: null,
                token: null,
                workspaceDir: null,
                version: null,
                lastError: null,
              }
            : {
                ready: true,
                baseUrl: 'http://127.0.0.1:45678',
                port: 45678,
                token: '0123456789abcdef0123456789abcdef',
                workspaceDir: '/tmp/ws',
                version: '1.0.0',
                lastError: null,
              };
        return payload as T;
      },
      fetchImpl: async (_input, init) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        capturedAuth = headers.Authorization ?? '';
        return new Response(
          JSON.stringify({
            capabilities: {
              providerId: 'codex-app-server',
              imageGeneration: true,
              imageEditing: true,
              streamingProgress: true,
              supportsCancel: true,
            },
            account: {
              authenticated: true,
              authMode: 'chatgpt_individual',
              planType: 'plus',
              rateLimits: null,
            },
            models: [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const config = await bridge.getEndpointConfig();
    assert.equal(config.mode, 'tauri-sidecar');
    assert.equal(config.baseUrl, 'http://127.0.0.1:45678');
    assert.equal(calls, 2);

    const status = await bridge.getAccountStatus();
    assert.equal(status.authenticated, true);
    assert.equal(capturedAuth, 'Bearer 0123456789abcdef0123456789abcdef');
  });

  it('throws PROVIDER_FAILURE when sidecar reports lastError and invokes open_external_url', async () => {
    const failing = new TauriBridgeTransport({
      pollIntervalMs: 10,
      readyTimeoutMs: 500,
      invokeImpl: async <T,>(): Promise<T> =>
        ({
          ready: false,
          baseUrl: null,
          port: null,
          token: null,
          workspaceDir: null,
          version: null,
          lastError: 'Port bind failed',
        }) as T,
    });

    await assert.rejects(
      () => failing.waitUntilReady(),
      (err: unknown) => isStudioError(err) && err.code === 'PROVIDER_FAILURE',
    );

    let openedUrl = '';
    const opener = new TauriBridgeTransport({
      invokeImpl: async <T,>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
        if (cmd === 'open_external_url') {
          openedUrl = String(args?.url ?? '');
        }
        return undefined as T;
      },
    });

    await opener.openExternalUrl('https://chatgpt.com');
    assert.equal(openedUrl, 'https://chatgpt.com');
  });

  it('invokes secret keyring and native file dialog IPC commands with typed payloads', async () => {
    const calls: { cmd: string; args?: Record<string, unknown> }[] = [];
    const bridge = new TauriBridgeTransport({
      invokeImpl: async <T,>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
        calls.push({ cmd, args });
        if (cmd === 'secret_has') return true as T;
        if (cmd === 'pick_image_file') {
          return { fileName: 'foto.png', dataBase64: 'iVBORw0KGgo=' } as T;
        }
        if (cmd === 'save_exported_file') {
          return '/home/user/Pictures/foto-export.png' as T;
        }
        return undefined as T;
      },
    });

    await bridge.setSecret('gemini_api_key', 'test-key-value');
    assert.equal(await bridge.hasSecret('gemini_api_key'), true);
    await bridge.deleteSecret('gemini_api_key');

    const picked = await bridge.pickImageFile();
    assert.deepEqual(picked, { fileName: 'foto.png', dataBase64: 'iVBORw0KGgo=' });

    const savedPath = await bridge.saveExportedFile('foto-export.png', 'iVBORw0KGgo=');
    assert.equal(savedPath, '/home/user/Pictures/foto-export.png');

    assert.deepEqual(
      calls.map((c) => c.cmd),
      ['secret_set', 'secret_has', 'secret_delete', 'pick_image_file', 'save_exported_file'],
    );
    assert.deepEqual(calls[0]?.args, { key: 'gemini_api_key', value: 'test-key-value' });
    assert.deepEqual(calls[4]?.args, { defaultName: 'foto-export.png', dataBase64: 'iVBORw0KGgo=' });
  });
});
