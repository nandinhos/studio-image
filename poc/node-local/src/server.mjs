import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Fastify from 'fastify';
import { processImageDeterministic } from './sharp-processor.mjs';
import { resolveConfinedPath, validateArtifact } from './codex-adapter.mjs';

export async function createLocalServer({ workspaceDir, sessionToken } = {}) {
  const token = sessionToken ?? crypto.randomBytes(24).toString('hex');
  const rootDir = fs.realpathSync(path.resolve(workspaceDir));
  const app = Fastify({ logger: false });

  // Loopback + Host + Origin + Ephemeral Bearer Token Guard
  app.addHook('onRequest', async (request, reply) => {
    const host = request.headers.host ?? '';
    const hostOk = /^127\.0\.0\.1(:\d+)?$/.test(host) || /^localhost(:\d+)?$/.test(host);
    if (!hostOk) {
      return reply.code(403).send({ error: 'Forbidden host header (DNS rebinding protection)' });
    }

    const origin = request.headers.origin;
    if (origin !== undefined) {
      const originOk = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin);
      if (!originOk) {
        return reply.code(403).send({ error: 'Forbidden cross-origin request' });
      }
    }

    const authHeader = request.headers.authorization ?? '';
    const expected = `Bearer ${token}`;
    const bufA = Buffer.from(authHeader);
    const bufB = Buffer.from(expected);
    if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
      return reply.code(401).send({ error: 'Unauthorized: missing or invalid loopback session token' });
    }
  });

  app.get('/health', async () => {
    return { status: 'ok', mode: 'loopback-only', pid: process.pid };
  });

  app.post('/api/process', async (request, reply) => {
    const body = request.body ?? {};
    try {
      const inputPath = resolveConfinedPath(rootDir, body.inputRelPath);
      const outputPath = resolveConfinedPath(rootDir, body.outputRelPath);
      validateArtifact(rootDir, body.inputRelPath);
      const res = await processImageDeterministic({
        inputPath,
        outputPath,
        brightness: body.brightness ?? 1.0,
        contrast: body.contrast ?? 1.0,
        saturation: body.saturation ?? 1.0,
        resize: body.resize ?? null,
        rotate: body.rotate ?? 0,
        textOverlay: body.textOverlay ?? null,
      });
      return res;
    } catch (err) {
      return reply.code(400).send({ error: err.message });
    }
  });

  await app.listen({ host: '127.0.0.1', port: 0 });
  const address = app.server.address();
  const port = typeof address === 'object' && address ? address.port : 0;

  return {
    app,
    token,
    port,
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => app.close(),
  };
}
