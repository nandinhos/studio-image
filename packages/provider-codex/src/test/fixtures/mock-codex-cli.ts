import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+8Z8AAAAASUVORK5CYII=';

const scenario = process.env.MOCK_CODEX_SCENARIO ?? 'happy';
const mockCodexHome = process.env.MOCK_CODEX_HOME ?? '/tmp/mock-codex-home';

const args = process.argv.slice(2);

if (args[0] === '--version') {
  process.stdout.write('codex-cli 0.172.0-mock\n');
  process.exit(0);
}

if (args[0] === 'login' && args[1] === 'status') {
  if (scenario === 'unauthenticated') {
    process.stdout.write('Not logged in\n');
    process.exit(1);
  }
  if (scenario === 'api-key-auth') {
    process.stdout.write('Logged in using API key\n');
    process.exit(0);
  }
  process.stdout.write('Logged in using ChatGPT\n');
  process.exit(0);
}

if (args[0] === 'login') {
  if (scenario === 'login-fail') {
    process.stderr.write('Simulated login failure\n');
    process.exit(1);
  }
  process.stdout.write('Open https://auth.openai.com/oauth/mock-session to complete login.\n');
  process.exit(0);
}

if (args[0] === 'logout') {
  if (scenario === 'logout-fail') {
    process.stderr.write('Simulated logout failure\n');
    process.exit(1);
  }
  process.stdout.write('Successfully logged out.\n');
  process.exit(0);
}

if (args[0] === 'exec') {
  const sendJsonl = (obj: unknown) => {
    process.stdout.write(JSON.stringify(obj) + '\n');
  };

  if (scenario === 'forbidden-script-fallback') {
    sendJsonl({
      type: 'item.started',
      item: {
        type: 'command_execution',
        command: 'python3 scripts/image_gen.py --prompt test',
      },
    });
    setTimeout(() => process.exit(0), 200);
  } else if (scenario === 'slow-exec') {
    sendJsonl({ type: 'turn.started' });
    setTimeout(() => {
      sendJsonl({ type: 'turn.completed' });
      process.exit(0);
    }, 5_000);
  } else {
    const hasInputFlag = args.includes('-i');
    sendJsonl({ type: 'turn.started' });
    sendJsonl({
      type: 'item.completed',
      item: {
        type: 'image_generation',
        status: 'completed',
        generationId: hasInputFlag ? 'gen-exec-edit-1' : 'gen-exec-1',
        revisedPrompt: hasInputFlag ? 'Edited via exec' : 'Generated via exec',
        result: SAMPLE_PNG_BASE64,
      },
    });
    sendJsonl({ type: 'turn.completed' });
    process.exit(0);
  }
}

// Modo app-server --stdio (JSON-RPC 2.0)
let initialized = false;
let activeTurnTimer: NodeJS.Timeout | null = null;
let activeThreadId = 'thread-mock-1';
let activeTurnId = 'turn-mock-1';

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

function send(obj: unknown): void {
  process.stdout.write(JSON.stringify(obj) + '\n');
}

function sendResult(id: number, result: unknown): void {
  send({ jsonrpc: '2.0', id, result });
}

function sendError(id: number, code: number, message: string): void {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

function sendNotification(method: string, params: Record<string, unknown>): void {
  send({ jsonrpc: '2.0', method, params });
}

rl.on('line', (line: string) => {
  const trimmed = line.trim();
  if (!trimmed) return;

  const msg = JSON.parse(trimmed) as {
    id?: number;
    method?: string;
    params?: Record<string, unknown>;
  };

  if (msg.method === 'initialize' && msg.id !== undefined) {
    sendResult(msg.id, {
      userAgent: 'mock-codex-app-server/0.172.0',
      codexHome: mockCodexHome,
      platformFamily: 'unix',
      platformOs: 'linux',
    });
    return;
  }

  if (msg.method === 'initialized') {
    initialized = true;
    return;
  }

  if (msg.id === undefined || !msg.method) {
    return;
  }

  const id = msg.id;
  const params = msg.params ?? {};

  if (!initialized) {
    sendError(id, -32002, 'Server not initialized');
    return;
  }

  switch (msg.method) {
    case 'test/inspectEnv': {
      sendResult(id, {
        hasOpenAiApiKey: process.env.OPENAI_API_KEY !== undefined,
        hasCodexApiKey: process.env.CODEX_API_KEY !== undefined,
        hasOpenAiBaseUrl: process.env.OPENAI_BASE_URL !== undefined,
        codexHomeEnv: process.env.CODEX_HOME ?? null,
      });
      return;
    }

    case 'test/triggerNotification': {
      sendNotification('test/event', { ok: true, seq: 1 });
      sendResult(id, { triggered: true });
      return;
    }

    case 'test/rpcError': {
      sendError(id, -32603, 'Simulated internal RPC failure');
      return;
    }

    case 'test/slowRpc': {
      setTimeout(() => {
        sendResult(id, { delayed: true });
      }, 2_000);
      return;
    }

    case 'modelProvider/capabilities/read': {
      sendResult(id, {
        imageGeneration: scenario !== 'capability-unsupported',
        webSearch: true,
      });
      return;
    }

    case 'account/read': {
      if (scenario === 'unauthenticated') {
        sendResult(id, { account: null, requiresOpenaiAuth: true, userId: null });
        return;
      }
      if (scenario === 'api-key-auth') {
        sendResult(id, { account: { type: 'apiKey' }, requiresOpenaiAuth: true, userId: null });
        return;
      }
      sendResult(id, {
        account: {
          type: 'chatgpt',
          email: 'secret-user@example.com',
          planType: 'plus',
          workspaceName: null,
        },
        userId: 'user-secret-123',
        requiresOpenaiAuth: true,
        workspaceRouting: {
          chatgptAccountId: 'acct-secret-456',
          backendOrigin: 'https://chatgpt.com',
          accountRoutingOverride: 'NO_CONSTRAINT',
        },
      });
      return;
    }

    case 'account/rateLimits/read': {
      const exhausted = scenario === 'rate-limited';
      sendResult(id, {
        accountId: 'acct-secret-456',
        ordinaryUsageAllowed: !exhausted,
        rateLimits: {
          limitId: 'codex',
          primary: {
            usedPercent: exhausted ? 100 : 12,
            windowDurationMins: 300,
            resetsAt: 1796337356,
          },
          secondary: {
            usedPercent: 18,
            windowDurationMins: 10080,
            resetsAt: 1796902959,
          },
          credits: {
            hasCredits: false,
            unlimited: false,
            balance: '0',
          },
          planType: 'plus',
        },
      });
      return;
    }

    case 'model/list': {
      sendResult(id, {
        data: [
          {
            id: 'gpt-6.2-sol',
            model: 'gpt-6.2-sol',
            displayName: 'GPT-6.2-Sol',
            isDefault: true,
            hidden: false,
            inputModalities: ['text', 'image'],
          },
          {
            id: 'gpt-hidden-internal',
            model: 'gpt-hidden-internal',
            displayName: 'Hidden Internal',
            isDefault: false,
            hidden: true,
            inputModalities: ['text'],
          },
          {
            id: 'gpt-6.2-astra',
            model: 'gpt-6.2-astra',
            displayName: 'GPT-6.2-Astra',
            isDefault: false,
            hidden: false,
            inputModalities: ['text', 'image', 'audio'],
          },
        ],
        nextCursor: null,
      });
      return;
    }

    case 'thread/start': {
      activeThreadId = 'thread-mock-1';
      sendResult(id, { thread: { id: activeThreadId } });
      return;
    }

    case 'turn/start': {
      activeTurnId = 'turn-mock-1';
      const inputArr = Array.isArray(params.input) ? params.input : [];
      const hasLocalImage = inputArr.some(
        (item) => typeof item === 'object' && item !== null && (item as { type?: string }).type === 'localImage',
      );
      sendResult(id, { turn: { id: activeTurnId } });

      sendNotification('turn/started', { threadId: activeThreadId, turn: { id: activeTurnId } });

      if (scenario === 'slow-turn-for-interrupt') {
        activeTurnTimer = setTimeout(() => {
          sendNotification('turn/completed', {
            threadId: activeThreadId,
            turn: { id: activeTurnId, status: 'completed' },
          });
        }, 5_000);
        return;
      }

      if (scenario === 'forbidden-script-fallback') {
        sendNotification('item/started', {
          threadId: activeThreadId,
          turnId: activeTurnId,
          item: {
            id: 'cmd-1',
            type: 'commandExecution',
            command: 'python3 scripts/image_gen.py --prompt hack',
            cwd: '/tmp',
            status: 'inProgress',
            commandActions: [],
          },
        });
        return;
      }

      sendNotification('item/started', {
        threadId: activeThreadId,
        turnId: activeTurnId,
        item: {
          id: 'img-1',
          type: 'imageGeneration',
          status: 'inProgress',
        },
      });

      sendNotification('account/rateLimits/updated', {
        accountId: 'acct-secret-456',
        ordinaryUsageAllowed: true,
        rateLimits: {
          primary: { usedPercent: 14, windowDurationMins: 300, resetsAt: 1796337356 },
          secondary: { usedPercent: 19, windowDurationMins: 10080, resetsAt: 1796902959 },
          credits: { hasCredits: false },
        },
      });

      if (scenario === 'saved-path-escape') {
        sendNotification('item/completed', {
          threadId: activeThreadId,
          turnId: activeTurnId,
          item: {
            id: 'img-1',
            type: 'imageGeneration',
            status: 'completed',
            savedPath: '/etc/passwd',
            generationId: 'gen-escape',
            revisedPrompt: 'escape',
          },
        });
      } else if (scenario === 'generate-inline-base64') {
        sendNotification('item/completed', {
          threadId: activeThreadId,
          turnId: activeTurnId,
          item: {
            id: 'img-1',
            type: 'imageGeneration',
            status: 'completed',
            result: SAMPLE_PNG_BASE64,
            generationId: 'gen-inline-1',
            revisedPrompt: 'Inline PNG prompt',
          },
        });
      } else {
        const outDir = path.join(mockCodexHome, 'generated_images', activeThreadId);
        fs.mkdirSync(outDir, { recursive: true });
        const savedPath = path.join(outDir, 'img-1.png');
        fs.writeFileSync(savedPath, Buffer.from(SAMPLE_PNG_BASE64, 'base64'));

        sendNotification('item/completed', {
          threadId: activeThreadId,
          turnId: activeTurnId,
          item: {
            id: 'img-1',
            type: 'imageGeneration',
            status: 'completed',
            savedPath,
            generationId: hasLocalImage ? 'gen-edit-1' : 'gen-saved-1',
            revisedPrompt: hasLocalImage ? 'Edited with localImage' : 'Generated savedPath PNG',
          },
        });
      }

      sendNotification('turn/completed', {
        threadId: activeThreadId,
        turn: { id: activeTurnId, status: 'completed' },
      });
      return;
    }

    case 'turn/interrupt': {
      if (activeTurnTimer !== null) {
        clearTimeout(activeTurnTimer);
        activeTurnTimer = null;
      }
      sendResult(id, {});
      sendNotification('turn/completed', {
        threadId: activeThreadId,
        turn: { id: activeTurnId, status: 'interrupted' },
      });
      return;
    }

    default: {
      sendError(id, -32601, `Method not found: ${msg.method}`);
    }
  }
});
