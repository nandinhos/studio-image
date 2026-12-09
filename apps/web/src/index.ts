export type { IStudioTransport } from '@nando/contracts';

export {
  TauriBridgeTransport,
  isTauriRuntime,
  type PickedImagePayload,
  type SidecarStatusPayload,
  type TauriBridgeTransportOptions,
  type TauriInvokeFn,
} from './transport/tauri-bridge-transport.js';
export {
  WebHttpTransport,
  extractAndScrubTokenFromLocation,
  type AccountOverviewResponse,
  type DeleteAssetResponse,
  type ExportAssetResponse,
  type ProjectHistoryResponse,
  type PromptCatalogResponse,
  type ProviderSummaryDto,
  type ProvidersListResponse,
  type WebHttpTransportOptions,
} from './transport/web-http-transport.js';
export {
  DEFAULT_CLIENT_PHOTOGRAPHIC,
  DEFAULT_CLIENT_PRESERVATION,
  canRedoSelection,
  canUndoSelection,
  createSelectionHistory,
  formatAssetOriginLabelPt,
  getIntensityLabelPt,
  pushSelectionHistory,
  redoSelection,
  removeAssetFromSelectionHistory,
  toggleCommandSelection,
  undoSelection,
  type ClientToggleResult,
  type SelectionHistoryState,
} from './state/nis-state.js';

export const WEB_MODULE_VERSION = '0.1.0';
