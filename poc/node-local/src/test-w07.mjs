import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildSanitizedEnv,
  resolveConfinedPath,
  validateArtifact,
  runCodexExec,
} from './codex-adapter.mjs';
import { createLocalServer } from './server.mjs';

const evidenceDir = path.resolve('/home/gacpac/projects/studio-image/evidence/w07-node-adapter');
fs.mkdirSync(evidenceDir, { recursive: true });
const sandboxWorkspace = path.join(evidenceDir, 'workspace');
fs.mkdirSync(sandboxWorkspace, { recursive: true });

// Copy real W03 artifact into isolated workspace for validation tests
const w03Src = path.resolve('/home/gacpac/projects/studio-image/evidence/codex-runs/w03/minimal-blue-cube.png');
const sampleInput = path.join(sandboxWorkspace, 'sample.png');
fs.copyFileSync(w03Src, sampleInput);

// Create a spoofed .png (text payload) to verify magic-byte MIME validation
const fakePng = path.join(sandboxWorkspace, 'fake.png');
fs.writeFileSync(fakePng, 'NOT_A_REAL_PNG_FILE');

const results = {};

// 1. Env sanitization (no API key inheritance)
process.env.OPENAI_API_KEY = 'sk-dummy-should-never-inherit';
const sanitized = buildSanitizedEnv();
assert.equal(sanitized.OPENAI_API_KEY, undefined, 'OPENAI_API_KEY must be stripped');
assert.equal(sanitized.CODEX_API_KEY, undefined, 'CODEX_API_KEY must be stripped');
delete process.env.OPENAI_API_KEY;
results.envSanitization = 'PASS';

// 2. Directory isolation (reject traversal & external path)
assert.throws(() => resolveConfinedPath(sandboxWorkspace, '../../etc/passwd'), /Directory isolation violation/);
assert.throws(() => resolveConfinedPath(sandboxWorkspace, '/etc/hosts'), /Directory isolation violation/);
results.directoryIsolation = 'PASS';

// 3. Artifact MIME & SHA-256 validation
const validArt = validateArtifact(sandboxWorkspace, 'sample.png');
assert.equal(validArt.mime, 'image/png');
assert.equal(validArt.sha256, 'b9403616f0e40d49cc682e65073e813070e3b0d482d86e5f57050d6bd5e7ad12');
assert.throws(() => validateArtifact(sandboxWorkspace, 'fake.png'), /Invalid artifact MIME/);
results.mimeAndHashValidation = { status: 'PASS', validArt };

// 4. Subprocess JSONL capture + real Codex exec (lightweight text turn to validate JSONL streaming)
const execRes = await runCodexExec({
  workspaceDir: sandboxWorkspace,
  prompt: 'Reply with exact single word READY without running any shell commands.',
  timeoutMs: 30_000,
});
assert.equal(execRes.exitCode, 0, `Codex exec exited with ${execRes.exitCode}: ${execRes.stderr}`);
assert.ok(execRes.eventCount >= 3, 'Should capture multiple JSONL events');
assert.ok(execRes.events.some((e) => e.type === 'thread.started'), 'Should observe thread.started');
assert.ok(execRes.events.some((e) => e.type === 'turn.completed'), 'Should observe turn.completed');
results.subprocessAndJsonl = {
  status: 'PASS',
  durationMs: execRes.durationMs,
  eventCount: execRes.eventCount,
  exitCode: execRes.exitCode,
};

// 5. Cancellation & Timeout handling (via AbortController on live codex exec)
const ac = new AbortController();
setTimeout(() => ac.abort(), 300);
const cancelRes = await runCodexExec({
  workspaceDir: sandboxWorkspace,
  prompt: 'Count slowly from 1 to 100 explaining each number in detail.',
  timeoutMs: 30_000,
  signal: ac.signal,
});
assert.equal(cancelRes.cancelled, true, 'Cancellation flag must be true');
results.cancellation = {
  status: 'PASS',
  durationMs: cancelRes.durationMs,
  exitCode: cancelRes.exitCode,
  exitSignal: cancelRes.exitSignal,
};

// 6. Timeout handling (short timeout triggers SIGTERM)
const timeoutRes = await runCodexExec({
  workspaceDir: sandboxWorkspace,
  prompt: 'Write a 500-word essay.',
  timeoutMs: 300,
});
assert.equal(timeoutRes.timedOut, true, 'Timeout flag must be true');
results.timeout = {
  status: 'PASS',
  durationMs: timeoutRes.durationMs,
  exitSignal: timeoutRes.exitSignal,
};

// 7. Loopback Fastify HTTP server + External Request Protection
const srv = await createLocalServer({ workspaceDir: sandboxWorkspace });
try {
  // 7a. Unauthorized (no Bearer token) -> 401
  const rNoAuth = await fetch(`${srv.baseUrl}/health`);
  assert.equal(rNoAuth.status, 401);

  // 7b. Wrong Bearer token -> 401
  const rBadAuth = await fetch(`${srv.baseUrl}/health`, {
    headers: { Authorization: 'Bearer wrong-token' },
  });
  assert.equal(rBadAuth.status, 401);

  // 7c. External Origin -> 403
  const rBadOrigin = await fetch(`${srv.baseUrl}/health`, {
    headers: {
      Authorization: `Bearer ${srv.token}`,
      Origin: 'https://evil.example.com',
    },
  });
  assert.equal(rBadOrigin.status, 403);

  // 7d. Valid loopback request with Bearer token -> 200
  const rOk = await fetch(`${srv.baseUrl}/health`, {
    headers: { Authorization: `Bearer ${srv.token}` },
  });
  assert.equal(rOk.status, 200);
  const healthJson = await rOk.json();
  assert.equal(healthJson.mode, 'loopback-only');

  // 7e. Process image via HTTP endpoint + directory traversal blocked via HTTP
  const rTrav = await fetch(`${srv.baseUrl}/api/process`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${srv.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ inputRelPath: '../../etc/passwd', outputRelPath: 'out.png' }),
  });
  assert.equal(rTrav.status, 400);

  const rProc = await fetch(`${srv.baseUrl}/api/process`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${srv.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      inputRelPath: 'sample.png',
      outputRelPath: 'processed-http.png',
      resize: { width: 256, height: 256 },
      brightness: 1.1,
    }),
  });
  assert.equal(rProc.status, 200);
  const procJson = await rProc.json();
  assert.equal(procJson.originalPreserved, true);
  assert.equal(procJson.output.width, 256);

  results.httpLoopbackSecurity = {
    status: 'PASS',
    port: srv.port,
    rejectedNoAuth: rNoAuth.status,
    rejectedBadAuth: rBadAuth.status,
    rejectedExternalOrigin: rBadOrigin.status,
    rejectedTraversal: rTrav.status,
    processedHttpBytes: procJson.output.bytes,
  };
} finally {
  await srv.close();
}

const mem = process.memoryUsage();
const report = {
  test: 'W07-Node-Local-Adapter',
  overallStatus: 'PASS',
  rssMB: Math.round((mem.rss / 1024 / 1024) * 100) / 100,
  results,
};
fs.writeFileSync(path.join(evidenceDir, 'w07-result.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
