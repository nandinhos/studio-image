import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isStudioError } from '@nando/contracts';
import { WebHttpTransport, extractAndScrubTokenFromLocation } from '../index.js';

describe('@nando/web: WebHttpTransport & token scrubbing', () => {
  it('extracts #token= from URL hash, scrubs it via replaceState, and persists in storage', () => {
    const store = new Map<string, string>();
    let replacedUrl = '';

    const token = extractAndScrubTokenFromLocation(
      { hash: '#token=abcdef1234567890abcdef1234567890&view=studio', pathname: '/', search: '' },
      (_data, _title, url) => {
        replacedUrl = url;
      },
      {
        getItem: (k) => store.get(k) ?? null,
        setItem: (k, v) => {
          store.set(k, v);
        },
      },
    );

    assert.equal(token, 'abcdef1234567890abcdef1234567890');
    assert.equal(replacedUrl, '/#view=studio');
    assert.equal(store.get('nando_studio_loopback_token'), token);

    const recovered = extractAndScrubTokenFromLocation(
      { hash: '', pathname: '/', search: '' },
      undefined,
      {
        getItem: (k) => store.get(k) ?? null,
        setItem: (k, v) => {
          store.set(k, v);
        },
      },
    );
    assert.equal(recovered, token);
  });

  it('sends Bearer authorization header and maps structured StudioError responses', async () => {
    let capturedAuth = '';
    const transport = new WebHttpTransport({
      baseUrl: 'http://127.0.0.1:4321',
      token: '0123456789abcdef0123456789abcdef',
      fetchImpl: async (_input, init) => {
        const headers = (init?.headers ?? {}) as Record<string, string>;
        capturedAuth = headers.Authorization ?? '';
        return new Response(JSON.stringify({ projects: [{ id: 'p1', name: 'Demo', workspaceRelDir: 'projects/demo', createdAt: '', updatedAt: '' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    const projects = await transport.listProjects();
    assert.equal(capturedAuth, 'Bearer 0123456789abcdef0123456789abcdef');
    assert.equal(projects.length, 1);

    const failingTransport = new WebHttpTransport({
      baseUrl: 'http://127.0.0.1:4321',
      token: '0123456789abcdef0123456789abcdef',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ error: { code: 'SECURITY_ORIGINAL_OVERWRITE', message: 'Blocked overwrite' } }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        ),
    });

    await assert.rejects(
      () => failingTransport.listProjects(),
      (err: unknown) => isStudioError(err) && err.code === 'SECURITY_ORIGINAL_OVERWRITE',
    );
  });
});
