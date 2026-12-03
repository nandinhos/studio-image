import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CodexAppServerAdapter } from '../index.js';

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
});
