export type { StudioSseEvent } from '@nando/contracts';

export {
  createStudioServer,
  type CreateStudioServerOptions,
  type StudioServerHandle,
} from './server.js';
export {
  assertValidSessionToken,
  generateSessionToken,
  isLoopbackHost,
  isLoopbackOrigin,
  mapStudioErrorToStatusCode,
  timingSafeTokenEqual,
} from './security/http-guards.js';
export * from './jobs/index.js';
export {
  ProviderRegistry,
  type ProviderSummary,
  type RegisteredProviderEntry,
} from './providers/provider-registry.js';
export { parseCliArgs, runCli, type CliOptions } from './cli.js';

export const SERVER_MODULE_VERSION = '0.1.0';
