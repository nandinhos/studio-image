import { spawn } from 'node:child_process';
import readline from 'node:readline';

const cleanEnv = { ...process.env };
delete cleanEnv.OPENAI_API_KEY;
delete cleanEnv.CODEX_API_KEY;
delete cleanEnv.OPENAI_BASE_URL;

const t0 = performance.now();
const child = spawn('codex', ['app-server', '--stdio'], {
  env: cleanEnv,
  stdio: ['pipe', 'pipe', 'pipe'],
});

const rl = readline.createInterface({ input: child.stdout });
const pending = new Map();

let stderr = '';
child.stderr.on('data', (d) => { stderr += d.toString(); });

rl.on('line', (line) => {
  if (!line.trim()) return;
  try {
    const msg = JSON.parse(line);
    if (msg.id !== undefined && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(msg.error);
      else resolve(msg.result);
    }
  } catch (e) {
    console.error('Non-JSON line:', line);
  }
});

let nextId = 1;
function rpc(method, params) {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Timeout waiting for ${method}`));
    }, 10000);
    pending.set(id, {
      resolve: (v) => { clearTimeout(timer); resolve(v); },
      reject: (e) => { clearTimeout(timer); reject(e); },
    });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
}

function notify(method, params) {
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
}

async function main() {
  const initRes = await rpc('initialize', {
    clientInfo: { name: 'nando-studio-probe', title: 'Nando Image Studio Probe', version: '0.1.0' },
    capabilities: { experimentalApi: true },
  });
  const initMs = Math.round(performance.now() - t0);
  notify('initialized', {});

  const acc = await rpc('account/read', { refreshToken: false });
  if (acc?.account) {
    if ('email' in acc.account && acc.account.email) acc.account.email = '<REDACTED>';
    if ('workspaceName' in acc.account && acc.account.workspaceName) acc.account.workspaceName = '<REDACTED>';
  }
  if (acc?.userId) acc.userId = '<REDACTED>';
  if (acc?.workspaceRouting?.chatgptAccountId) acc.workspaceRouting.chatgptAccountId = '<REDACTED>';

  const caps = await rpc('modelProvider/capabilities/read', {});
  const models = await rpc('model/list', { includeHidden: false, limit: 50 });
  const rateLimits = await rpc('account/rateLimits/read', {});
  if (rateLimits?.accountId) rateLimits.accountId = '<REDACTED>';

  console.log(JSON.stringify({
    startupMs: initMs,
    initialize: initRes,
    account: acc,
    capabilities: caps,
    models: (models?.data || []).map((m) => ({
      id: m.id,
      model: m.model,
      displayName: m.displayName,
      isDefault: m.isDefault,
      inputModalities: m.inputModalities,
      supportsPersonality: m.supportsPersonality,
    })),
    rateLimits,
    stderr: stderr.trim() || null,
  }, null, 2));

  child.kill('SIGTERM');
  process.exit(0);
}

main().catch((err) => {
  console.error('Probe failed:', err, 'stderr:', stderr);
  child.kill('SIGTERM');
  process.exit(1);
});
