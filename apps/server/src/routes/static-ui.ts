import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { resolveConfinedPath } from '@nando/core';

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
};

export function registerStaticUiRoutes(app: FastifyInstance, webDistDir: string): void {
  if (!fs.existsSync(webDistDir)) {
    return;
  }

  const realWebDist = fs.realpathSync(path.resolve(webDistDir));
  const indexHtmlPath = path.join(realWebDist, 'index.html');

  app.get('/*', async (request, reply) => {
    const urlPath = request.url.split('?')[0] ?? '/';
    if (urlPath.startsWith('/api/') || urlPath === '/health') {
      return reply.code(404).send({
        error: { code: 'STORAGE_NOT_FOUND', message: 'Route not found.' },
      });
    }

    const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    let targetPath: string;
    try {
      targetPath = resolveConfinedPath(realWebDist, rel);
    } catch {
      return reply.code(403).send({
        error: { code: 'SECURITY_PATH_ISOLATION', message: 'Forbidden static path.' },
      });
    }

    if (!fs.existsSync(targetPath) || fs.statSync(targetPath).isDirectory()) {
      if (!fs.existsSync(indexHtmlPath)) {
        return reply.code(404).send({
          error: { code: 'STORAGE_NOT_FOUND', message: 'Static UI bundle not found.' },
        });
      }
      targetPath = indexHtmlPath;
    }

    const ext = path.extname(targetPath).toLowerCase();
    const contentType = CONTENT_TYPES[ext] ?? 'application/octet-stream';
    reply.header('Content-Type', contentType);
    return reply.send(fs.readFileSync(targetPath));
  });
}
