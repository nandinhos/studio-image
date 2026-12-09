export type { IImageProviderAdapter } from '@nando/contracts';

export {
  CodexAppServerClient,
  isInstalled,
  type CodexAppServerClientOptions,
  type CodexAppServerHandshake,
  type CodexCliConfig,
  type CodexInstalledCheckOptions,
} from './app-server-client.js';
export {
  CodexAppServerAdapter,
  type CodexAppServerAdapterOptions,
} from './app-server-adapter.js';
export {
  CodexExecAdapter,
  type CodexExecAdapterOptions,
} from './exec-adapter.js';
export {
  mapAccountStatus,
  mapModelsList,
  mapRateLimitsSnapshot,
} from './mappers.js';
export {
  isRecord,
  readBoolean,
  readNumber,
  readString,
  redactPiiFromObject,
  type JsonRpcErrorPayload,
  type JsonRpcNotification,
  type JsonRpcRequest,
  type JsonRpcResponse,
} from './protocol-types.js';

export const PROVIDER_CODEX_VERSION = '0.1.0';
