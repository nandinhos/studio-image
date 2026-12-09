export const ALLOWED_ENV_KEYS = [
  'HOME',
  'PATH',
  'LANG',
  'LC_ALL',
  'TERM',
  'CODEX_HOME',
  'USER',
  'TMPDIR',
] as const;

export const FORBIDDEN_ENV_KEYS = [
  'OPENAI_API_KEY',
  'CODEX_API_KEY',
  'OPENAI_BASE_URL',
  'OPENAI_ORG_ID',
  'OPENAI_PROJECT_ID',
] as const;

const FORBIDDEN_ENV_PATTERN = /^(OPENAI_.*|CODEX_API_KEY)$/i;

/**
 * Constrói um ambiente sanitizado por whitelist para subprocessos,
 * bloqueando qualquer vazamento de chaves de API pagas.
 */
export function buildSanitizedEnv(
  extra: Record<string, string> = {},
  sourceEnv: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const env: Record<string, string> = {};

  for (const key of ALLOWED_ENV_KEYS) {
    const value = sourceEnv[key];
    if (typeof value === 'string' && value.length > 0) {
      env[key] = value;
    }
  }

  for (const [key, value] of Object.entries(extra)) {
    if (FORBIDDEN_ENV_PATTERN.test(key)) {
      continue;
    }
    env[key] = value;
  }

  for (const forbiddenKey of FORBIDDEN_ENV_KEYS) {
    delete env[forbiddenKey];
  }

  for (const key of Object.keys(env)) {
    if (FORBIDDEN_ENV_PATTERN.test(key)) {
      delete env[key];
    }
  }

  return env;
}
