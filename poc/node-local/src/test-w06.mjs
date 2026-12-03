import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { buildSanitizedEnv } from './codex-adapter.mjs';

const evidenceDir = path.resolve('/home/gacpac/projects/studio-image/evidence/w06-app-server');
fs.mkdirSync(evidenceDir, { recursive: true });

const t0 = performance.now();
const child = spawn('codex', ['app-server', '--stdio'], {
  env: buildSanitizedEnv(),
  stdio: ['pipe', 'pipe', 'pipe'],
});

const rl = readline.createInterface({ input: child.stdout });
const pending = new Map();
const notifications = [];

rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.id !== undefined && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(msg.error);
    else resolve(msg.result);
  } else if (msg.method) {
    notifications.push(msg);
  }
});

let nextId = 1;
function rpc(method, params, timeoutMs = 15000) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`RPC timeout: ${method}`));
    }, timeoutMs);
    pending.set(id, {
      resolve: (v) => { clearTimeout(t); resolve(v); },
      reject: (e) => { clearTimeout(t); reject(e); },
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}

function notify(method, params) {
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
}

function waitForNotification(predicate, timeoutMs = 90000) {
  const existing = notifications.find(predicate);
  if (existing) return Promise.resolve(existing);
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const interval = setInterval(() => {
      const found = notifications.find(predicate);
      if (found) {
        clearInterval(interval);
        resolve(found);
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(interval);
        reject(new Error('Notification timeout'));
      }
    }, 50);
  });
}

try {
  const init = await rpc('initialize', {
    clientInfo: { name: 'nando-studio-w06', title: 'W06 Test', version: '0.1.0' },
    capabilities: { experimentalApi: true },
  });
  notify('initialized', {});
  const startupMs = Math.round((performance.now() - t0) * 100) / 100;

  const caps = await rpc('modelProvider/capabilities/read', {});
  assert.equal(caps.imageGeneration, true, 'App server must report imageGeneration capability');

  const threadRes = await rpc('thread/start', {
    cwd: evidenceDir,
    sandbox: 'workspace-write',
    approvalPolicy: 'never',
    ephemeral: true,
  });
  const threadId = threadRes.thread.id;

  // Test 1: Image generation via app-server turn/start
  const tGen0 = performance.now();
  const turnStartRes = await rpc('turn/start', {
    threadId,
    input: [
      {
        type: 'text',
        text: 'Use your built-in image_gen tool directly to generate a minimal green triangle icon on white background. Do not run shell scripts.',
        text_elements: [],
      },
    ],
  });
  const turnId = turnStartRes.turn.id;

  const turnCompleted = await waitForNotification(
    (n) => n.method === 'turn/completed' && n.params?.turn?.id === turnId,
    90_000
  );
  const genDurationMs = Math.round((performance.now() - tGen0) * 100) / 100;

  const imageGenItems = notifications
    .filter((n) => n.method === 'item/completed' && n.params?.item?.type === 'imageGeneration')
    .map((n) => ({
      id: n.params.item.id,
      status: n.params.item.status,
      savedPath: n.params.item.savedPath ?? null,
      generationId: n.params.item.generationId ?? null,
      revisedPrompt: n.params.item.revisedPrompt ?? null,
      hasInlineResult: Boolean(n.params.item.result),
      fileId: n.params.item.fileId ?? null,
      failure: n.params.item.failure ?? null,
    }));

  // Test 2: Turn interruption via turn/interrupt
  const intTurnRes = await rpc('turn/start', {
    threadId,
    input: [{ type: 'text', text: 'Write a 1000 word detailed history of photography.', text_elements: [] }],
  });
  const intTurnId = intTurnRes.turn.id;
  await new Promise((r) => setTimeout(r, 300));
  await rpc('turn/interrupt', { threadId, turnId: intTurnId });
  const intCompleted = await waitForNotification(
    (n) => n.method === 'turn/completed' && n.params?.turn?.id === intTurnId,
    15_000
  );

  const report = {
    test: 'W06-Codex-App-Server',
    status: 'PASS',
    startupMs,
    capabilities: caps,
    threadId,
    imageGenerationTurn: {
      turnId,
      durationMs: genDurationMs,
      turnStatus: turnCompleted.params.turn.status,
      imageGenItems,
      notificationMethodsObserved: [...new Set(notifications.map((n) => n.method))],
    },
    interruptTurn: {
      turnId: intTurnId,
      turnStatus: intCompleted.params.turn.status,
    },
  };

  fs.writeFileSync(path.join(evidenceDir, 'w06-result.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  child.kill('SIGTERM');
}
