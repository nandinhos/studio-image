import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AccountStatus,
  AssetRecord,
  ProjectRecord,
  SmartPresetRecord,
  StudioCommandDefinition,
  StudioGroupDefinition,
} from '@nando/contracts';
import { createSelectionHistory, pushSelectionHistory } from '../state/nis-state.js';
import { TauriBridgeTransport, isTauriRuntime } from '../transport/tauri-bridge-transport.js';
import { WebHttpTransport, type ProviderSummaryDto } from '../transport/web-http-transport.js';

export interface UseStudioSessionOptions {
  readonly onModeChange: (mode: 'generate' | 'edit') => void;
  readonly onOpenOnboarding: () => void;
  readonly onError: (message: string | null) => void;
}

export function useStudioSession({
  onModeChange,
  onOpenOnboarding,
  onError,
}: UseStudioSessionOptions) {
  const inTauri = useMemo(() => isTauriRuntime(), []);
  const tauriBridge = useMemo(() => (inTauri ? new TauriBridgeTransport() : null), [inTauri]);
  const transport = useMemo(() => new WebHttpTransport(inTauri ? { token: '' } : {}), [inTauri]);

  const [hasToken, setHasToken] = useState(() => !inTauri && transport.hasToken());
  const [desktopBootError, setDesktopBootError] = useState<string | null>(null);

  const [studios, setStudios] = useState<readonly StudioGroupDefinition[]>([]);
  const [commands, setCommands] = useState<readonly StudioCommandDefinition[]>([]);
  const [presets, setPresets] = useState<readonly SmartPresetRecord[]>([]);
  const [providers, setProviders] = useState<readonly ProviderSummaryDto[]>([]);
  const [activeProviderId, setActiveProviderId] = useState<string>('auto');
  const [account, setAccount] = useState<AccountStatus | null>(null);

  const [projects, setProjects] = useState<readonly ProjectRecord[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [assets, setAssets] = useState<readonly AssetRecord[]>([]);
  const [selectionHistory, setSelectionHistory] = useState(() => createSelectionHistory());
  const [blobUrls, setBlobUrls] = useState<Record<string, string>>({});

  const blobCacheRef = useRef<Record<string, string>>({});
  const selectedAssetId =
    selectionHistory.index >= 0 ? (selectionHistory.entries[selectionHistory.index] ?? '') : '';

  const selectAsset = useCallback(
    (assetId: string) => {
      setSelectionHistory((prev) => pushSelectionHistory(prev, assetId));
      if (assetId) {
        onModeChange('edit');
      }
    },
    [onModeChange],
  );

  const loadAssetBlob = useCallback(
    async (assetId: string) => {
      if (!assetId || blobCacheRef.current[assetId]) return;
      const url = await transport.fetchAssetBlobUrl(assetId);
      blobCacheRef.current[assetId] = url;
      setBlobUrls((prev) => ({ ...prev, [assetId]: url }));
    },
    [transport],
  );

  const revokeAssetBlob = useCallback((assetId: string) => {
    const cachedUrl = blobCacheRef.current[assetId];
    if (!cachedUrl) return;
    URL.revokeObjectURL(cachedUrl);
    delete blobCacheRef.current[assetId];
    setBlobUrls((prev) => {
      const next = { ...prev };
      delete next[assetId];
      return next;
    });
  }, []);

  const loadProjectAssets = useCallback(
    async (projectId: string) => {
      if (!projectId) {
        setAssets([]);
        setSelectionHistory(createSelectionHistory());
        return;
      }
      const history = await transport.getProjectHistory(projectId);
      setAssets(history.assets);
      const lastId = history.assets.length > 0 ? history.assets[history.assets.length - 1]!.id : '';
      setSelectionHistory(createSelectionHistory(lastId));
      onModeChange(lastId ? 'edit' : 'generate');
    },
    [onModeChange, transport],
  );

  const bootstrap = useCallback(async () => {
    if (!transport.hasToken()) return;
    onError(null);
    try {
      const [catalog, loadedPresets, providerList, loadedProjects, overview, settings] = await Promise.all([
        transport.getPromptCatalog(),
        transport.listPresets(),
        transport.listProviders(),
        transport.listProjects(),
        transport.getAccountOverview(),
        transport.getSettings(),
      ]);

      setStudios(catalog.studios);
      setCommands(catalog.commands);
      setPresets(loadedPresets);
      setProviders(providerList.providers);
      setActiveProviderId(providerList.activeProviderId);
      setAccount(overview.account);

      const hasAuthenticatedProvider = providerList.providers.some((p) => p.account.authenticated);
      if (!hasAuthenticatedProvider && settings.onboardingDismissed !== true) {
        onOpenOnboarding();
      }

      let activeProjects = loadedProjects;
      if (activeProjects.length === 0) {
        const defaultProj = await transport.createProject('Projeto Inicial');
        activeProjects = [defaultProj];
      }

      setProjects(activeProjects);
      const firstId = activeProjects[0]!.id;
      setSelectedProjectId(firstId);
      await loadProjectAssets(firstId);
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : 'Falha ao inicializar estúdio.');
    }
  }, [loadProjectAssets, onError, onOpenOnboarding, transport]);

  useEffect(() => {
    if (!inTauri || hasToken || !tauriBridge) return;
    let cancelled = false;

    tauriBridge
      .getEndpointConfig()
      .then((cfg) => {
        if (cancelled) return;
        transport.configureEndpoint(cfg.baseUrl, cfg.token);
        setHasToken(transport.hasToken());
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setDesktopBootError(err instanceof Error ? err.message : 'Falha ao iniciar motor local.');
      });

    return () => {
      cancelled = true;
    };
  }, [hasToken, inTauri, tauriBridge, transport]);

  useEffect(() => {
    if (!hasToken) return;
    void bootstrap();
  }, [bootstrap, hasToken]);

  const selectedAsset = useMemo(
    () => assets.find((a) => a.id === selectedAssetId) ?? null,
    [assets, selectedAssetId],
  );

  const parentAsset = useMemo(
    () => (selectedAsset?.parentAssetId ? assets.find((a) => a.id === selectedAsset.parentAssetId) ?? null : null),
    [assets, selectedAsset],
  );

  useEffect(() => {
    if (selectedAsset) void loadAssetBlob(selectedAsset.id);
    if (parentAsset) void loadAssetBlob(parentAsset.id);
  }, [loadAssetBlob, parentAsset, selectedAsset]);

  useEffect(() => {
    return () => {
      for (const url of Object.values(blobCacheRef.current)) {
        URL.revokeObjectURL(url);
      }
    };
  }, []);

  return {
    inTauri,
    tauriBridge,
    transport,
    hasToken,
    setHasToken,
    desktopBootError,
    studios,
    commands,
    presets,
    setPresets,
    providers,
    setProviders,
    activeProviderId,
    setActiveProviderId,
    account,
    setAccount,
    projects,
    setProjects,
    selectedProjectId,
    setSelectedProjectId,
    assets,
    setAssets,
    selectionHistory,
    setSelectionHistory,
    selectedAssetId,
    selectedAsset,
    parentAsset,
    blobUrls,
    selectAsset,
    loadAssetBlob,
    revokeAssetBlob,
    loadProjectAssets,
  };
}
