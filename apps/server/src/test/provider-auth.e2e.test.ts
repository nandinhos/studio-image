import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import type { ProviderAuthActionResult, StudioSseEvent } from '@nando/contracts';
import { SharpPipeline, WorkspaceArtifactStore } from '@nando/core';
import { CodexAppServerAdapter } from '@nando/provider-codex';
import { GeminiImageProviderAdapter } from '@nando/provider-gemini';
import { ProviderRegistry, createStudioServer, type ProviderSummary } from '../index.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nando-provider-auth-')));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('@nando/server: Provider Auth E2E, SSE provider.auth.updated & Settings Secret Guard', () => {
  it('runs full google-gemini auth/start -> SSE -> GET /api/providers -> auth/logout cycle without leaking secrets', async () => {
    const dir = createTempDir();
    const store = new WorkspaceArtifactStore(dir);
    const processor = new SharpPipeline({ rootDir: dir });

    const codexAdapter = new CodexAppServerAdapter({
      clientOptions: { codexBin: '/nonexistent/nando-codex-missing-e2e' },
    });
    const geminiAdapter = new GeminiImageProviderAdapter({
      getApiKey: () => null,
    });

    const registry = new ProviderRegistry();
    registry.register({
      id: codexAdapter.providerId,
      displayName: 'ChatGPT (Codex OAuth)',
      adapter: codexAdapter,
    });
    registry.register({
      id: geminiAdapter.providerId,
      displayName: 'Google Gemini / Imagen',
      adapter: geminiAdapter,
    });

    const server = await createStudioServer({
      store,
      processor,
      providerRegistry: registry,
    });

    const authHeaders = {
      Authorization: `Bearer ${server.token}`,
      'Content-Type': 'application/json',
    };

    const sseEvents: StudioSseEvent[] = [];
    const unsubscribe = server.eventBus.subscribe((event) => {
      sseEvents.push(event);
    });

    const testSecretKey = 'AIzaSuperSecretTestKeyForE2EOnly12345';

    try {
      // 1. Initial GET /api/providers includes installed flag and zero secrets
      const initialRes = await fetch(`${server.baseUrl}/api/providers`, {
        headers: { Authorization: `Bearer ${server.token}` },
      });
      assert.equal(initialRes.status, 200);
      const initialBody = (await initialRes.json()) as {
        providers: ProviderSummary[];
        activeProviderId: string;
      };
      const codexSummary = initialBody.providers.find((p) => p.id === 'codex-app-server');
      const geminiSummary = initialBody.providers.find((p) => p.id === 'google-gemini');
      assert.equal(codexSummary?.installed, false);
      assert.equal(codexSummary?.account.authenticated, false);
      assert.equal(geminiSummary?.installed, true);
      assert.equal(geminiSummary?.account.authenticated, false);

      // 2. POST /api/providers/google-gemini/auth/start
      const startRes = await fetch(`${server.baseUrl}/api/providers/google-gemini/auth/start`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ apiKey: testSecretKey }),
      });
      assert.equal(startRes.status, 200);
      const startText = await startRes.text();
      assert.equal(startText.includes(testSecretKey), false);
      const startBody = JSON.parse(startText) as { auth: ProviderAuthActionResult };
      assert.equal(startBody.auth.providerId, 'google-gemini');
      assert.equal(startBody.auth.installed, true);
      assert.equal(startBody.auth.account.authenticated, true);
      assert.equal(startBody.auth.account.authMode, 'byok_api_key');

      // 3. Verify SSE provider.auth.updated emitted (authenticated: true, no secret)
      const startEvent = sseEvents.find(
        (ev) => ev.type === 'provider.auth.updated' && ev.providerId === 'google-gemini' && ev.account.authenticated,
      );
      assert.ok(startEvent);
      assert.equal(JSON.stringify(startEvent).includes(testSecretKey), false);

      // 4. GET /api/providers reflects authenticated: true without echoing apiKey
      const afterStartRes = await fetch(`${server.baseUrl}/api/providers`, {
        headers: { Authorization: `Bearer ${server.token}` },
      });
      assert.equal(afterStartRes.status, 200);
      const afterStartText = await afterStartRes.text();
      assert.equal(afterStartText.includes(testSecretKey), false);
      const afterStartBody = JSON.parse(afterStartText) as { providers: ProviderSummary[] };
      const geminiAfterStart = afterStartBody.providers.find((p) => p.id === 'google-gemini');
      assert.equal(geminiAfterStart?.account.authenticated, true);

      // 5. POST /api/providers/google-gemini/auth/logout
      const logoutRes = await fetch(`${server.baseUrl}/api/providers/google-gemini/auth/logout`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({}),
      });
      assert.equal(logoutRes.status, 200);
      const logoutBody = (await logoutRes.json()) as { auth: ProviderAuthActionResult };
      assert.equal(logoutBody.auth.providerId, 'google-gemini');
      assert.equal(logoutBody.auth.installed, true);
      assert.equal(logoutBody.auth.account.authenticated, false);
      assert.equal(logoutBody.auth.account.authMode, 'unauthenticated');

      // 6. Verify SSE provider.auth.updated emitted (authenticated: false)
      const logoutEvent = sseEvents.find(
        (ev) => ev.type === 'provider.auth.updated' && ev.providerId === 'google-gemini' && !ev.account.authenticated,
      );
      assert.ok(logoutEvent);

      // 7. Negative test: PUT /api/settings rejects sensitive keys with 400 and SQLite stores nothing
      const badSettingsRes1 = await fetch(`${server.baseUrl}/api/settings`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ geminiApiKey: testSecretKey, onboardingDismissed: true }),
      });
      assert.equal(badSettingsRes1.status, 400);
      const badErr1 = (await badSettingsRes1.json()) as { error: { code: string } };
      assert.equal(badErr1.error.code, 'VALIDATION_ERROR');

      const badSettingsRes2 = await fetch(`${server.baseUrl}/api/settings`, {
        method: 'PUT',
        headers: authHeaders,
        body: JSON.stringify({ authToken: 'secret-token-value' }),
      });
      assert.equal(badSettingsRes2.status, 400);
      const badErr2 = (await badSettingsRes2.json()) as { error: { code: string } };
      assert.equal(badErr2.error.code, 'VALIDATION_ERROR');

      const persistedSettings = await store.getAllSettings();
      const serializedSettings = JSON.stringify(persistedSettings);
      assert.equal(serializedSettings.includes(testSecretKey), false);
      assert.equal(serializedSettings.includes('geminiApiKey'), false);
      assert.equal(serializedSettings.includes('authToken'), false);
      assert.equal(serializedSettings.includes('onboardingDismissed'), false);
    } finally {
      unsubscribe();
      await server.close();
      await codexAdapter.close();
      store.close();
    }
  });
});
