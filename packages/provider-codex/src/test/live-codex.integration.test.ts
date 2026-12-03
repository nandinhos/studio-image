import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  CodexAppServerAdapter,
  CodexAppServerClient,
  isRecord,
  readString,
} from '../index.js';

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nando-live-codex-')));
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

describe('live codex app-server integration (opt-in)', { skip: process.env.RUN_LIVE_CODEX !== '1' }, () => {
  it('verifies capabilities, ChatGPT account without PII, models, and live turn/interrupt without OPENAI_API_KEY', async () => {
    const cleanSourceEnv: NodeJS.ProcessEnv = { ...process.env };
    delete cleanSourceEnv.OPENAI_API_KEY;
    delete cleanSourceEnv.CODEX_API_KEY;
    delete cleanSourceEnv.OPENAI_BASE_URL;

    const client = new CodexAppServerClient({
      sourceEnv: cleanSourceEnv,
    });
    const adapter = new CodexAppServerAdapter({ client });

    try {
      const caps = await adapter.getCapabilities();
      assert.equal(caps.imageGeneration, true);
      assert.equal(caps.imageEditing, true);

      const status = await adapter.getAccountStatus();
      assert.equal(status.authenticated, true);
      assert.equal(status.authMode, 'chatgpt_individual');

      const serialized = JSON.stringify(status);
      assert.equal(serialized.includes('@'), false);
      assert.equal(serialized.includes('userId'), false);
      assert.equal(serialized.includes('accountId'), false);

      const models = await adapter.listModels();
      assert.ok(models.length > 0);
      assert.ok(models.some((m) => m.isDefault));

      const sandboxDir = createTempDir();
      const threadRes = await client.request<unknown>('thread/start', {
        cwd: sandboxDir,
        sandbox: 'workspace-write',
        approvalPolicy: 'never',
        ephemeral: true,
      });

      const threadObj = isRecord(threadRes) && isRecord(threadRes.thread) ? threadRes.thread : null;
      const threadId = threadObj ? readString(threadObj, 'id') : null;
      assert.ok(threadId, 'Expected thread/start to return thread.id');

      let completedStatus: string | null = null;
      let targetTurnId: string | null = null;

      const completedPromise = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          unsubscribe();
          reject(new Error('Timed out waiting for turn/completed after turn/interrupt'));
        }, 15_000);

        const unsubscribe = client.onNotification((msg) => {
          if (msg.method !== 'turn/completed') return;
          const turnObj = msg.params && isRecord(msg.params.turn) ? msg.params.turn : null;
          const id = turnObj ? readString(turnObj, 'id') : null;
          if (targetTurnId !== null && id !== targetTurnId) return;
          completedStatus = turnObj ? readString(turnObj, 'status') : null;
          clearTimeout(timer);
          unsubscribe();
          resolve();
        });
      });

      const turnRes = await client.request<unknown>('turn/start', {
        threadId,
        input: [
          {
            type: 'text',
            text: 'Write a very long 1500 word essay about the history of optics and photography.',
            text_elements: [],
          },
        ],
      });

      const turnObj = isRecord(turnRes) && isRecord(turnRes.turn) ? turnRes.turn : null;
      targetTurnId = turnObj ? readString(turnObj, 'id') : null;
      assert.ok(targetTurnId, 'Expected turn/start to return turn.id');

      await new Promise((r) => setTimeout(r, 300));
      await client.request('turn/interrupt', { threadId, turnId: targetTurnId });
      await completedPromise;

      assert.equal(completedStatus, 'interrupted');
    } finally {
      await client.close();
      assert.equal(client.isRunning, false);
    }
  });
});
