import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { Codex } from '@openai/codex-sdk';
import { buildSanitizedEnv } from './codex-adapter.mjs';

const evidenceDir = path.resolve('/home/gacpac/projects/studio-image/evidence/w05-codex-sdk');
fs.mkdirSync(evidenceDir, { recursive: true });

const inputImage = path.resolve('/home/gacpac/projects/studio-image/evidence/codex-runs/w04/input-synthetic.png');

// Use isolated env without OPENAI_API_KEY / CODEX_API_KEY to enforce ChatGPT individual login
const codex = new Codex({
  env: buildSanitizedEnv(),
});

const thread = codex.startThread({
  workingDirectory: evidenceDir,
  skipGitRepoCheck: true,
  sandboxMode: 'read-only',
  approvalPolicy: 'never',
});

// 1. Streamed multimodal turn (local_image + text + structured outputSchema)
const t0 = performance.now();
const schema = {
  type: 'object',
  properties: {
    dominantColor: { type: 'string' },
    shape: { type: 'string' },
  },
  required: ['dominantColor', 'shape'],
  additionalProperties: false,
};

const { events } = await thread.runStreamed(
  [
    { type: 'text', text: 'Identify the dominant color and shape of the centered object in this image. Return JSON only.' },
    { type: 'local_image', path: inputImage },
  ],
  { outputSchema: schema }
);

const observedEvents = [];
let finalResponse = '';
let usage = null;
for await (const ev of events) {
  observedEvents.push(ev.type);
  if (ev.type === 'item.completed' && ev.item.type === 'agent_message') {
    finalResponse = ev.item.text;
  }
  if (ev.type === 'turn.completed') {
    usage = ev.usage;
  }
}
const streamMs = Math.round((performance.now() - t0) * 100) / 100;
const parsed = JSON.parse(finalResponse);
assert.ok(thread.id, 'Thread ID must be populated');
assert.ok(parsed.dominantColor && parsed.shape);

// 2. Cancellation via AbortSignal
const ac = new AbortController();
setTimeout(() => ac.abort(new Error('SDK cancel test')), 250);
let abortedCorrectly = false;
const t1 = performance.now();
try {
  await thread.run('Explain color theory in 500 words.', { signal: ac.signal });
} catch (err) {
  abortedCorrectly = true;
}
const cancelMs = Math.round((performance.now() - t1) * 100) / 100;
assert.equal(abortedCorrectly, true, 'AbortSignal must abort SDK turn');

const report = {
  test: 'W05-Codex-SDK',
  sdkVersion: '0.173.0',
  status: 'PASS',
  threadId: thread.id,
  multimodalTurn: {
    durationMs: streamMs,
    observedEvents,
    parsedOutput: parsed,
    usage,
  },
  cancellation: {
    abortedCorrectly,
    durationMs: cancelMs,
  },
};

fs.writeFileSync(path.join(evidenceDir, 'w05-result.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
