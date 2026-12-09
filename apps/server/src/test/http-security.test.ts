import assert from 'node:assert/strict';
import http from 'node:http';
import { describe, it } from 'node:test';
import { isStudioError } from '@nando/contracts';
import { createStudioServer } from '../index.js';

function rawHttpRequest(options: {
  port: number;
  path: string;
  headers: Record<string, string>;
}): Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port: options.port,
        path: options.path,
        method: 'GET',
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8'),
            headers: res.headers,
          });
        });
      },
    );
    req.on('error', reject);
    req.end();
  });
}

describe('@nando/server: loopback HTTP security guards', () => {
  it('rejects short sessionToken (< 24 bytes)', async () => {
    await assert.rejects(
      () => createStudioServer({ sessionToken: 'short-token' }),
      (err: unknown) => isStudioError(err) && err.code === 'SECURITY_UNAUTHORIZED_HTTP',
    );
  });

  it('enforces Bearer token, Host, Origin, and no-store headers on loopback', async () => {
    const server = await createStudioServer();

    try {
      const noAuth = await fetch(`${server.baseUrl}/health`);
      assert.equal(noAuth.status, 401);

      const badAuth = await fetch(`${server.baseUrl}/health`, {
        headers: { Authorization: 'Bearer wrong-token-1234567890123456' },
      });
      assert.equal(badAuth.status, 401);

      const badOrigin = await fetch(`${server.baseUrl}/health`, {
        headers: {
          Authorization: `Bearer ${server.token}`,
          Origin: 'https://evil.example',
        },
      });
      assert.equal(badOrigin.status, 403);

      const badHost = await rawHttpRequest({
        port: server.port,
        path: '/health',
        headers: {
          Host: 'evil.example:3000',
          Authorization: `Bearer ${server.token}`,
        },
      });
      assert.equal(badHost.status, 403);

      const ok = await fetch(`${server.baseUrl}/health`, {
        headers: {
          Authorization: `Bearer ${server.token}`,
          Origin: `http://localhost:${server.port}`,
        },
      });
      assert.equal(ok.status, 200);
      assert.equal(ok.headers.get('cache-control'), 'no-store');
      assert.equal(ok.headers.get('referrer-policy'), 'no-referrer');
      assert.equal(ok.headers.get('x-content-type-options'), 'nosniff');

      const payload = (await ok.json()) as { status: string; mode: string };
      assert.equal(payload.status, 'ok');
      assert.equal(payload.mode, 'loopback-only');
    } finally {
      await server.close();
    }
  });

  it('allows Tauri v2 origins with CORS preflight while rejecting spoofed origins', async () => {
    const server = await createStudioServer();

    try {
      for (const origin of ['http://tauri.localhost', 'tauri://localhost']) {
        const preflight = await fetch(`${server.baseUrl}/api/projects`, {
          method: 'OPTIONS',
          headers: {
            Origin: origin,
            'Access-Control-Request-Method': 'POST',
            'Access-Control-Request-Headers': 'Authorization, Content-Type',
          },
        });
        assert.equal(preflight.status, 204);
        assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
        assert.match(preflight.headers.get('access-control-allow-headers') ?? '', /Authorization/i);

        const health = await fetch(`${server.baseUrl}/health`, {
          headers: {
            Authorization: `Bearer ${server.token}`,
            Origin: origin,
          },
        });
        assert.equal(health.status, 200);
        assert.equal(health.headers.get('access-control-allow-origin'), origin);
      }

      const spoofedOrigin = await fetch(`${server.baseUrl}/health`, {
        headers: {
          Authorization: `Bearer ${server.token}`,
          Origin: 'http://tauri.localhost.evil.com',
        },
      });
      assert.equal(spoofedOrigin.status, 403);

      const evilPreflight = await fetch(`${server.baseUrl}/api/projects`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil.example' },
      });
      assert.equal(evilPreflight.status, 403);
    } finally {
      await server.close();
    }
  });
});
