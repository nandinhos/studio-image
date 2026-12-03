import fs from 'node:fs';
import path from 'node:path';
import { StudioError } from '@nando/contracts';

function isWithinRoot(root: string, target: string): boolean {
  return target === root || target.startsWith(root + path.sep);
}

function throwPathIsolation(message: string, details?: Record<string, unknown>): never {
  throw new StudioError('SECURITY_PATH_ISOLATION', message, details);
}

/**
 * Resolve e confina um caminho dentro de `rootDir`, bloqueando path traversal,
 * null bytes e symlinks que apontem para fora da raiz confinada.
 */
export function resolveConfinedPath(rootDir: string, targetPath: string): string {
  if (targetPath.includes('\0') || rootDir.includes('\0')) {
    throwPathIsolation('Path contains null byte.', { targetPath });
  }

  const resolvedRootInput = path.resolve(rootDir);
  if (!fs.existsSync(resolvedRootInput)) {
    throwPathIsolation(`Workspace root directory does not exist: ${resolvedRootInput}`, {
      rootDir: resolvedRootInput,
    });
  }

  const realRoot = fs.realpathSync(resolvedRootInput);
  const candidate = path.resolve(realRoot, targetPath);

  if (!isWithinRoot(realRoot, candidate)) {
    throwPathIsolation(`Directory isolation violation: ${targetPath} escapes ${realRoot}`, {
      targetPath,
      realRoot,
    });
  }

  // Verifica se o próprio candidato existe (inclusive como symlink quebrado)
  let candidateLstat: fs.Stats | null = null;
  try {
    candidateLstat = fs.lstatSync(candidate);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT' && code !== 'ENOTDIR') {
      throwPathIsolation(`Unable to inspect target path: ${targetPath}`, { targetPath, code });
    }
  }

  if (candidateLstat?.isSymbolicLink()) {
    if (fs.existsSync(candidate)) {
      const realCandidate = fs.realpathSync(candidate);
      if (!isWithinRoot(realRoot, realCandidate)) {
        throwPathIsolation(`Symlink isolation violation: ${realCandidate} escapes ${realRoot}`, {
          targetPath,
          realCandidate,
          realRoot,
        });
      }
      return realCandidate;
    }

    // Symlink quebrado (dangling): resolve o alvo relativo ao diretório do symlink
    const linkTarget = fs.readlinkSync(candidate);
    const resolvedLinkTarget = path.resolve(path.dirname(candidate), linkTarget);
    if (!isWithinRoot(realRoot, resolvedLinkTarget)) {
      throwPathIsolation(`Dangling symlink isolation violation: ${resolvedLinkTarget} escapes ${realRoot}`, {
        targetPath,
        resolvedLinkTarget,
        realRoot,
      });
    }

    // Valida também o ancestral existente do alvo do symlink quebrado
    let linkCursor = path.dirname(resolvedLinkTarget);
    while (!fs.existsSync(linkCursor)) {
      const parent = path.dirname(linkCursor);
      if (parent === linkCursor) {
        break;
      }
      linkCursor = parent;
    }
    if (fs.existsSync(linkCursor)) {
      const realLinkAncestor = fs.realpathSync(linkCursor);
      if (!isWithinRoot(realRoot, realLinkAncestor)) {
        throwPathIsolation(`Dangling symlink ancestor escapes root: ${realLinkAncestor}`, {
          targetPath,
          realLinkAncestor,
          realRoot,
        });
      }
    }
  }

  // Caminha para cima até o ancestral existente mais próximo e verifica realpath
  let cursor = candidate;
  while (!fs.existsSync(cursor)) {
    const parent = path.dirname(cursor);
    if (parent === cursor) {
      throwPathIsolation(`No existing ancestor found for path: ${targetPath}`, { targetPath });
    }
    cursor = parent;
  }

  const realAncestor = fs.realpathSync(cursor);
  if (!isWithinRoot(realRoot, realAncestor)) {
    throwPathIsolation(`Symlink isolation violation: ${realAncestor} escapes ${realRoot}`, {
      targetPath,
      realAncestor,
      realRoot,
    });
  }

  const relFromAncestor = path.relative(cursor, candidate);
  const canonical = relFromAncestor.length === 0 ? realAncestor : path.join(realAncestor, relFromAncestor);

  if (!isWithinRoot(realRoot, canonical)) {
    throwPathIsolation(`Canonical path isolation violation: ${canonical} escapes ${realRoot}`, {
      targetPath,
      canonical,
      realRoot,
    });
  }

  return canonical;
}
