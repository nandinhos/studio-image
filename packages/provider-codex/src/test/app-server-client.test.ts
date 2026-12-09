import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isStudioError } from '@nando/contracts';
import { CodexAppServerClient, redactPiiFromObject } from '../index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MOCK_CLI_PATH = path.join(__dirname, 'fixtures', 'mock-codex-cli.js');

describe('@nando/provider-codex: CodexAppServerClient', () => {
  it('completes initialize/initialized handshake, sanitizes env, receives notifications, and closes cleanly', async () => {
    const client = new CodexAppServerClient({
      codexBin: process.execPath,
      codexArgs: [MOCK_CLI_PATH],
      sourceEnv: {
        PATH: process.env.PATH,
        CODEX_HOME: '/tmp/custom-codex-home',
        OPENAI_API_KEY: 'sk-should-be-stripped',
        CODEX_API_KEY: 'ck-should-be-stripped',
        OPENAI_BASE_URL: 'https://blocked.example',
      },
      extraEnv: {
        MOCK_CODEX_HOME: '/tmp/custom-codex-home',
        OPENAI_API_KEY: 'sk-extra-stripped',
      },
    });

    const events: string[] = [];
    const unsubscribe = client.onNotification((msg) => {
      events.push(msg.method);
    });

    try {
      const handshake = await client.start();
      assert.equal(handshake.codexHome, '/tmp/custom-codex-home');
      assert.equal(client.codexHome, '/tmp/custom-codex-home');
      assert.equal(client.isRunning, true);

      const envReport = await client.request<{
        hasOpenAiApiKey: boolean;
        hasCodexApiKey: boolean;
        hasOpenAiBaseUrl: boolean;
        codexHomeEnv: string | null;
      }>('test/inspectEnv');

      assert.equal(envReport.hasOpenAiApiKey, false);
      assert.equal(envReport.hasCodexApiKey, false);
      assert.equal(envReport.hasOpenAiBaseUrl, false);
      assert.equal(envReport.codexHomeEnv, '/tmp/custom-codex-home');

      await client.request('test/triggerNotification');
      assert.ok(events.includes('test/event'));
    } finally {
      unsubscribe();
      await client.close();
      assert.equal(client.isRunning, false);
    }
  });

  it('maps RPC errors to PROVIDER_FAILURE and RPC timeouts to JOB_TIMEOUT', async () => {
    const client = new CodexAppServerClient({
      codexBin: process.execPath,
      codexArgs: [MOCK_CLI_PATH],
      defaultRpcTimeoutMs: 250,
    });

    try {
      await client.start();

      await assert.rejects(
        () => client.request('test/rpcError'),
        (err: unknown) => isStudioError(err) && err.code === 'PROVIDER_FAILURE',
      );

      await assert.rejects(
        () => client.request('test/slowRpc', {}, 150),
        (err: unknown) => isStudioError(err) && err.code === 'JOB_TIMEOUT',
      );
    } finally {
      await client.close();
    }
  });

  it('redacts PII keys recursively via redactPiiFromObject', () => {
    const redacted = redactPiiFromObject({
      email: 'user@example.com',
      userId: 'u-1',
      nested: {
        accountId: 'a-1',
        chatgptAccountId: 'c-1',
        planType: 'plus',
      },
    });
    const serialized = JSON.stringify(redacted);
    assert.equal(serialized.includes('user@example.com'), false);
    assert.equal(serialized.includes('u-1'), false);
    assert.equal(serialized.includes('a-1'), false);
    assert.equal(serialized.includes('c-1'), false);
    assert.equal(serialized.includes('plus'), true);
  });
});
