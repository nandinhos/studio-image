export type { IStudioTransport } from '@nando/contracts';

export {
  WebHttpTransport,
  extractAndScrubTokenFromLocation,
  type AccountOverviewResponse,
  type ExportAssetResponse,
  type ProjectHistoryResponse,
  type WebHttpTransportOptions,
} from './transport/web-http-transport.js';

export const WEB_MODULE_VERSION = '0.1.0';
