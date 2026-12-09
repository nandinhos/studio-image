import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isStudioError } from '@nando/contracts';
import { CodexAppServerAdapter, isInstalled } from '../index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCK_CLI_PATH = path.join(__dirname, 'fixtures', 'mock-codex-cli.js');

function makeAdapter(scenario: string): CodexAppServerAdapter {
  return new CodexAppServerAdapter({
    clientOptions: {
      codexBin: process.execPath,
      codexArgs: [MOCK_CLI_PATH],
      extraEnv: {
        MOCK_CODEX_SCENARIO: scenario,
      },
    },
  });
}

describe('@nando/provider-codex: capabilities, account status & models', () => {
  it('reads capabilities and filters hidden models in listModels()', async () => {
    const adapter = makeAdapter('happy');
    try {
      const caps = await adapter.getCapabilities();
      assert.equal(caps.providerId, 'codex-app-server');
      assert.equal(caps.imageGeneration, true);
      assert.equal(caps.imageEditing, true);
      assert.equal(caps.streamingProgress, true);
      assert.equal(caps.supportsCancel, true);

      const models = await adapter.listModels();
      assert.equal(models.length, 2);
      assert.equal(models[0]?.id, 'gpt-6.2-sol');
      assert.equal(models[0]?.isDefault, true);
      assert.deepEqual(models[0]?.inputModalities, ['text', 'image']);
      assert.deepEqual(models[1]?.inputModalities, ['text', 'image']);
    } finally {
      await adapter.close();
    }
  });

  it('returns chatgpt_individual account status with rateLimits and zero PII', async () => {
    let observedRateLimitUpdate = false;
    const adapter = new CodexAppServerAdapter({
      clientOptions: {
        codexBin: process.execPath,
        codexArgs: [MOCK_CLI_PATH],
        extraEnv: { MOCK_CODEX_SCENARIO: 'happy' },
      },
      onRateLimitsUpdated: () => {
        observedRateLimitUpdate = true;
      },
    });

    try {
      const status = await adapter.getAccountStatus();
      assert.equal(status.authenticated, true);
      assert.equal(status.authMode, 'chatgpt_individual');
      assert.equal(status.planType, 'plus');
      assert.equal(status.rateLimits?.ordinaryUsageAllowed, true);
      assert.equal(status.rateLimits?.primary?.usedPercent, 12);
      assert.equal(status.rateLimits?.secondary?.usedPercent, 18);
      assert.equal(observedRateLimitUpdate, true);

      const serialized = JSON.stringify(status);
      assert.equal(serialized.includes('secret-user@example.com'), false);
      assert.equal(serialized.includes('user-secret-123'), false);
      assert.equal(serialized.includes('acct-secret-456'), false);
    } finally {
      await adapter.close();
    }
  });

  it('maps apiKey and unauthenticated account states properly', async () => {
    const apiKeyAdapter = makeAdapter('api-key-auth');
    const unauthAdapter = makeAdapter('unauthenticated');
    try {
      const apiKeyStatus = await apiKeyAdapter.getAccountStatus();
      assert.equal(apiKeyStatus.authenticated, true);
      assert.equal(apiKeyStatus.authMode, 'byok_api_key');

      const unauthStatus = await unauthAdapter.getAccountStatus();
      assert.equal(unauthStatus.authenticated, false);
      assert.equal(unauthStatus.authMode, 'unauthenticated');
      assert.equal(unauthStatus.rateLimits, null);
    } finally {
      await apiKeyAdapter.close();
      await unauthAdapter.close();
    }
  });

  it('detects installed CLI via --version and returns false on ENOENT without throwing', async () => {
    const adapter = makeAdapter('happy');
    const missingAdapter = new CodexAppServerAdapter({
      clientOptions: {
        codexBin: '/nonexistent/nando-missing-codex-binary-xyz',
      },
    });
    try {
      assert.equal(await adapter.isInstalled(), true);
      assert.equal(await missingAdapter.isInstalled(), false);
      assert.equal(
        await isInstalled({ codexBin: '/nonexistent/nando-missing-codex-binary-xyz', timeoutMs: 1_000 }),
        false,
      );
    } finally {
      await adapter.close();
      await missingAdapter.close();
    }
  });

  it('runs startAuth() capturing https authUrl and validates account status without PII', async () => {
    const adapter = makeAdapter('happy');
    try {
      const result = await adapter.startAuth();
      assert.equal(result.providerId, 'codex-app-server');
      assert.equal(result.installed, true);
      assert.equal(result.authUrl, 'https://auth.openai.com/oauth/mock-session');
      assert.equal(result.account.authenticated, true);
      assert.equal(result.account.authMode, 'chatgpt_individual');
      assert.equal(JSON.stringify(result).includes('secret-user@example.com'), false);
    } finally {
      await adapter.close();
    }
  });

  it('rejects startAuth() with PROVIDER_FAILURE when Codex CLI is not installed', async () => {
    const missingAdapter = new CodexAppServerAdapter({
      clientOptions: {
        codexBin: '/nonexistent/nando-missing-codex-binary-xyz',
      },
    });
    try {
      await assert.rejects(
        () => missingAdapter.startAuth(),
        (err: unknown) => isStudioError(err) && err.code === 'PROVIDER_FAILURE',
      );
    } finally {
      await missingAdapter.close();
    }
  });

  it('runs logout() closing the RPC client and returning clean result', async () => {
    const adapter = makeAdapter('unauthenticated');
    try {
      const result = await adapter.logout();
      assert.equal(result.providerId, 'codex-app-server');
      assert.equal(result.installed, true);
      assert.equal(result.account.authenticated, false);
      assert.equal(result.account.authMode, 'unauthenticated');
      assert.equal(result.authUrl, null);
    } finally {
      await adapter.close();
    }
  });
});
