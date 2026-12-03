export type { IImageProviderAdapter } from '@nando/contracts';

export {
  CodexAppServerClient,
  type CodexAppServerClientOptions,
  type CodexAppServerHandshake,
} from './app-server-client.js';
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
