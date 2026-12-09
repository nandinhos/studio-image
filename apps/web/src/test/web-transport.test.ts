import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isStudioError } from '@nando/contracts';
import { WebHttpTransport, extractAndScrubTokenFromLocation } from '../index.js';

describe('@nando/web: WebHttpTransport & token scrubbing', () => {
  it('extracts #token= from URL hash, scrubs it via replaceState, and persists in storage', () => {
    const store = new Map<string, string>();
    let replacedUrl = '';

    const token = extractAndScrubTokenFromLocation(
      { hash: '#token=abcdef1234567890abcdef1234567890&view=studio', pathname: '/', search: '' },
      (_data, _title, url) => {
        replacedUrl = url;
      },
      {
        getItem: (k) => store.get(k) ?? null,
        setItem: (k, v) => {
          store.set(k, v);
        },
      },
    );

    assert.equal(token, 'abcdef1234567890abcdef1234567890');
    assert.equal(replacedUrl, '/#view=studio');
    assert.equal(store.get('nando_studio_loopback_token'), token);

    const recovered = extractAndScrubTokenFromLocation(
      { hash: '', pathname: '/', search: '' },
      undefined,
      {
        getItem: (k) => store.get(k) ?? null,
        setItem: (k, v) => {
          store.set(k, v);
        },
      },
    );
    assert.equal(recovered, token);
  });

  it('sends Bearer authorization header and maps structured StudioError responses', async () => {
    let capturedAuth = '';
    const transport = new WebHttpTransport({
      baseUrl: 'http://127.0.0.1:4321',
      token: '0123456789abcdef0123456789abcdef',
      fetchImpl: async (_input, init) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        capturedAuth = headers.Authorization ?? '';
        return new Response(JSON.stringify({ projects: [{ id: 'p1', name: 'Demo', workspaceRelDir: 'projects/demo', createdAt: '', updatedAt: '' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    const projects = await transport.listProjects();
    assert.equal(capturedAuth, 'Bearer 0123456789abcdef0123456789abcdef');
    assert.equal(projects.length, 1);

    const failingTransport = new WebHttpTransport({
      baseUrl: 'http://127.0.0.1:4321',
      token: '0123456789abcdef0123456789abcdef',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ error: { code: 'SECURITY_ORIGINAL_OVERWRITE', message: 'Blocked overwrite' } }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        ),
    });

    await assert.rejects(
      () => failingTransport.listProjects(),
      (err: unknown) => isStudioError(err) && err.code === 'SECURITY_ORIGINAL_OVERWRITE',
    );
  });

  it('sends DELETE /api/assets/:id with Bearer authorization header', async () => {
    let capturedMethod = '';
    let capturedUrl = '';
    let capturedAuth = '';
    const transport = new WebHttpTransport({
      baseUrl: 'http://127.0.0.1:4321',
      token: '0123456789abcdef0123456789abcdef',
      fetchImpl: async (input, init) => {
        capturedUrl = typeof input === 'string' ? input : input.toString();
        capturedMethod = init?.method ?? 'GET';
        const headers = (init?.headers ?? {}) as Record<string, string>;
        capturedAuth = headers.Authorization ?? '';
        return new Response(
          JSON.stringify({ deleted: true, assetId: 'asset-1', reparentedChildren: 1 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    const result = await transport.deleteAsset('asset-1');
    assert.equal(capturedMethod, 'DELETE');
    assert.equal(capturedUrl, 'http://127.0.0.1:4321/api/assets/asset-1');
    assert.equal(capturedAuth, 'Bearer 0123456789abcdef0123456789abcdef');
    assert.deepEqual(result, { deleted: true, assetId: 'asset-1', reparentedChildren: 1 });
  });

  it('starts unauthenticated when token is explicitly empty and activates after configureEndpoint', async () => {
    const transport = new WebHttpTransport({ token: '' });
    assert.equal(transport.hasToken(), false);

    transport.configureEndpoint('http://127.0.0.1:45678/', '0123456789abcdef0123456789abcdef');
    assert.equal(transport.hasToken(), true);
    const cfg = await transport.getEndpointConfig();
    assert.equal(cfg.baseUrl, 'http://127.0.0.1:45678');
    assert.equal(cfg.token, '0123456789abcdef0123456789abcdef');
  });

  it('calls provider auth endpoints, getSettings, and subscribes to provider.auth.updated SSE', async () => {
    const requests: { url: string; method: string; body: string | null }[] = [];
    const transport = new WebHttpTransport({
      baseUrl: 'http://127.0.0.1:4321',
      token: '0123456789abcdef0123456789abcdef',
      fetchImpl: async (input, init) => {
        const url = typeof input === 'string' ? input : input.toString();
        const method = init?.method ?? 'GET';
        const body = typeof init?.body === 'string' ? init.body : null;
        requests.push({ url, method, body });

        if (url.endsWith('/api/settings')) {
          return new Response(JSON.stringify({ settings: { onboardingDismissed: true } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.endsWith('/api/providers/google-gemini/auth/start')) {
          return new Response(
            JSON.stringify({
              auth: {
                providerId: 'google-gemini',
                installed: true,
                account: { authenticated: true, authMode: 'api_key', planType: null, rateLimits: null },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.endsWith('/api/providers/google-gemini/auth/logout')) {
          return new Response(
            JSON.stringify({
              auth: {
                providerId: 'google-gemini',
                installed: true,
                account: { authenticated: false, authMode: 'unauthenticated', planType: null, rateLimits: null },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      },
    });

    const settings = await transport.getSettings();
    assert.equal(settings.onboardingDismissed, true);

    const started = await transport.startProviderAuth('google-gemini', { apiKey: 'dummy-key' });
    assert.equal(started.providerId, 'google-gemini');
    assert.equal(started.account.authenticated, true);

    const loggedOut = await transport.logoutProvider('google-gemini');
    assert.equal(loggedOut.account.authenticated, false);

    assert.equal(requests[0]?.method, 'GET');
    assert.equal(requests[1]?.method, 'POST');
    assert.equal(requests[2]?.method, 'POST');

    // Testa assinatura SSE de provider.auth.updated com EventSource mockado
    const listeners = new Map<string, ((ev: MessageEvent<string>) => void)[]>();
    let closed = false;
    class MockEventSource {
      constructor(public readonly url: string) {}
      addEventListener(type: string, fn: (ev: MessageEvent<string>) => void) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      }
      removeEventListener(type: string, fn: (ev: MessageEvent<string>) => void) {
        const list = listeners.get(type) ?? [];
        listeners.set(
          type,
          list.filter((item) => item !== fn),
        );
      }
      close() {
        closed = true;
      }
    }

    const originalEventSource = globalThis.EventSource;
    (globalThis as unknown as { EventSource: unknown }).EventSource = MockEventSource;
    try {
      const received: unknown[] = [];
      const unsub = transport.subscribeEvents((ev) => received.push(ev));
      const authListeners = listeners.get('provider.auth.updated') ?? [];
      assert.equal(authListeners.length, 1);

      authListeners[0]?.({
        data: JSON.stringify({
          type: 'provider.auth.updated',
          providerId: 'codex-app-server',
          installed: true,
          account: { authenticated: true, authMode: 'chatgpt_individual', planType: 'plus', rateLimits: null },
          timestamp: '2026-12-09T00:00:00.000Z',
        }),
      } as MessageEvent<string>);

      assert.equal(received.length, 1);
      unsub();
      assert.equal(closed, true);
    } finally {
      (globalThis as unknown as { EventSource: unknown }).EventSource = originalEventSource;
    }
  });
});
