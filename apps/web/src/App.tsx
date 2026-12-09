import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AccountStatus,
  AssetRecord,
  JobRecord,
  PhotographicParams,
  PreservationProtocol,
  ProjectRecord,
  SidebarSectionId,
  SmartPresetRecord,
  StudioCommandDefinition,
  StudioCommandId,
  StudioGroupDefinition,
} from '@nando/contracts';
import { AccountsModal } from './components/AccountsModal.js';
import { CanvasStage } from './components/CanvasStage.js';
import { RightStudioPanel } from './components/RightStudioPanel.js';
import { StatusBar } from './components/StatusBar.js';
import { StudioSidebar } from './components/StudioSidebar.js';
import {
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
} from './state/nis-state.js';
import { TauriBridgeTransport, isTauriRuntime } from './transport/tauri-bridge-transport.js';
import { WebHttpTransport, type ProviderSummaryDto } from './transport/web-http-transport.js';

export function App() {
  const inTauri = useMemo(() => isTauriRuntime(), []);
  const tauriBridge = useMemo(() => (inTauri ? new TauriBridgeTransport() : null), [inTauri]);
  const transport = useMemo(() => new WebHttpTransport(inTauri ? { token: '' } : {}), [inTauri]);

  const [hasToken, setHasToken] = useState(() => !inTauri && transport.hasToken());
  const [desktopBootError, setDesktopBootError] = useState<string | null>(null);
  const [manualToken, setManualToken] = useState('');

  // Catálogo, Presets e Provedores
  const [studios, setStudios] = useState<readonly StudioGroupDefinition[]>([]);
  const [commands, setCommands] = useState<readonly StudioCommandDefinition[]>([]);
  const [presets, setPresets] = useState<readonly SmartPresetRecord[]>([]);
  const [providers, setProviders] = useState<readonly ProviderSummaryDto[]>([]);
  const [activeProviderId, setActiveProviderId] = useState<string>('auto');
  const [account, setAccount] = useState<AccountStatus | null>(null);

  // Navegação e Projetos
  const [activeSection, setActiveSection] = useState<SidebarSectionId>('styles');
  const [projects, setProjects] = useState<readonly ProjectRecord[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [assets, setAssets] = useState<readonly AssetRecord[]>([]);
  const [selectionHistory, setSelectionHistory] = useState(() => createSelectionHistory());
  const [blobUrls, setBlobUrls] = useState<Record<string, string>>({});

  // Estado do Motor de Prompt NIS
  const [mode, setMode] = useState<'generate' | 'edit'>('generate');
  const [activeCommands, setActiveCommands] = useState<readonly StudioCommandId[]>([]);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [conflictNotice, setConflictNotice] = useState<string | null>(null);
  const [photographic, setPhotographic] = useState<PhotographicParams>(DEFAULT_CLIENT_PHOTOGRAPHIC);
  const [preservation, setPreservation] = useState<PreservationProtocol>(DEFAULT_CLIENT_PRESERVATION);
  const [artisticDirection, setArtisticDirection] = useState('');

  // Execução & Modais
  const [activeJob, setActiveJob] = useState<JobRecord | null>(null);
  const [progressMessage, setProgressMessage] = useState<string | null>(null);
  const [statusText, setStatusText] = useState('Pronto');
  const [sseConnected, setSseConnected] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [composedPreview, setComposedPreview] = useState<string | null>(null);
  const [accountsModalOpen, setAccountsModalOpen] = useState(false);
  const [accountsModalIsOnboarding, setAccountsModalIsOnboarding] = useState(false);
  const [savePresetModalOpen, setSavePresetModalOpen] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [assetPendingDelete, setAssetPendingDelete] = useState<{
    readonly asset: AssetRecord;
    readonly versionNumber: number;
  } | null>(null);
  const [deletingAsset, setDeletingAsset] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const blobCacheRef = useRef<Record<string, string>>({});
  const selectedAssetId =
    selectionHistory.index >= 0 ? (selectionHistory.entries[selectionHistory.index] ?? '') : '';

  const selectAsset = useCallback((assetId: string) => {
    setSelectionHistory((prev) => pushSelectionHistory(prev, assetId));
    if (assetId) {
      setMode('edit');
    }
  }, []);

  const loadAssetBlob = useCallback(
    async (assetId: string) => {
      if (!assetId || blobCacheRef.current[assetId]) return;
      const url = await transport.fetchAssetBlobUrl(assetId);
      blobCacheRef.current[assetId] = url;
      setBlobUrls((prev) => ({ ...prev, [assetId]: url }));
    },
    [transport],
  );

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
      setMode(lastId ? 'edit' : 'generate');
    },
    [transport],
  );

  const bootstrap = useCallback(async () => {
    if (!transport.hasToken()) return;
    setErrorBanner(null);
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
        setAccountsModalIsOnboarding(true);
        setAccountsModalOpen(true);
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
      setErrorBanner(err instanceof Error ? err.message : 'Falha ao inicializar estúdio.');
    }
  }, [loadProjectAssets, transport]);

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

  useEffect(() => {
    if (!hasToken) return;
    setSseConnected(true);
    const unsub = transport.subscribeEvents((event) => {
      if (event.type === 'account.rateLimits.updated') {
        setAccount((prev) => (prev ? { ...prev, rateLimits: event.rateLimits } : prev));
        return;
      }
      if (event.type === 'provider.auth.updated') {
        setProviders((prev) =>
          prev.map((p) =>
            p.id === event.providerId
              ? { ...p, installed: event.installed, account: event.account }
              : p,
          ),
        );
        setAccount((prev) => {
          if (activeProviderId === event.providerId || activeProviderId === 'auto') {
            return event.account;
          }
          return prev;
        });
        return;
      }
      if (event.type === 'job.started') {
        setStatusText('Renderizando...');
        setProgressMessage('Turno iniciado no motor de imagem...');
        return;
      }
      if (event.type === 'job.progress') {
        setStatusText('Renderizando...');
        setProgressMessage(`${event.phase}: ${event.message}`);
        return;
      }
      if (event.type === 'job.completed') {
        setStatusText('Pronto');
        setProgressMessage(null);
        setActiveJob((prev) => (prev && prev.id === event.jobId ? { ...prev, status: 'completed' } : prev));
        setAssets((prev) => (prev.some((a) => a.id === event.asset.id) ? prev : [...prev, event.asset]));
        selectAsset(event.asset.id);
        return;
      }
      if (event.type === 'job.cancelled') {
        setStatusText('Pronto');
        setProgressMessage('Renderização cancelada.');
        setActiveJob((prev) => (prev && prev.id === event.jobId ? { ...prev, status: 'cancelled' } : prev));
        return;
      }
      if (event.type === 'job.failed') {
        setStatusText('Pronto');
        setProgressMessage(null);
        setErrorBanner(`${event.errorCode}: ${event.message}`);
        setActiveJob((prev) => (prev && prev.id === event.jobId ? { ...prev, status: 'failed' } : prev));
      }
    });

    return () => {
      unsub();
      setSseConnected(false);
    };
  }, [activeProviderId, hasToken, selectAsset, transport]);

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
    if (assetPendingDelete) {
      void loadAssetBlob(assetPendingDelete.asset.id);
    }
  }, [assetPendingDelete, loadAssetBlob]);

  useEffect(() => {
    if (!assetPendingDelete || deletingAsset) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDeleteError(null);
        setAssetPendingDelete(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [assetPendingDelete, deletingAsset]);

  const handleConfirmDeleteAsset = useCallback(async () => {
    if (!assetPendingDelete || deletingAsset) return;
    const target = assetPendingDelete;
    setDeletingAsset(true);
    setDeleteError(null);
    setErrorBanner(null);

    try {
      await transport.deleteAsset(target.asset.id);

      const cachedUrl = blobCacheRef.current[target.asset.id];
      if (cachedUrl) {
        URL.revokeObjectURL(cachedUrl);
        delete blobCacheRef.current[target.asset.id];
        setBlobUrls((prev) => {
          const next = { ...prev };
          delete next[target.asset.id];
          return next;
        });
      }

      const history = await transport.getProjectHistory(selectedProjectId);
      const remainingAssets = history.assets;
      const fallbackAsset =
        selectedAssetId === target.asset.id
          ? remainingAssets[Math.max(0, Math.min(target.versionNumber - 2, remainingAssets.length - 1))] ??
            remainingAssets[remainingAssets.length - 1] ??
            null
          : remainingAssets.find((a) => a.id === selectedAssetId) ?? null;

      setAssets(remainingAssets);
      setSelectionHistory((prev) =>
        removeAssetFromSelectionHistory(prev, target.asset.id, fallbackAsset?.id ?? ''),
      );
      if (remainingAssets.length === 0) {
        setMode('generate');
      }
      setAssetPendingDelete(null);
      setStatusText('Edição excluída');
      setTimeout(() => setStatusText('Pronto'), 2000);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Falha ao excluir edição.';
      setDeleteError(msg);
      setErrorBanner(msg);
    } finally {
      setDeletingAsset(false);
    }
  }, [assetPendingDelete, deletingAsset, selectedAssetId, selectedProjectId, transport]);

  useEffect(() => {
    return () => {
      for (const url of Object.values(blobCacheRef.current)) {
        URL.revokeObjectURL(url);
      }
    };
  }, []);

  const summaryBullets = useMemo(() => {
    return [
      `Modo: ${mode === 'edit' ? 'Edição de imagem' : 'Geração nova'}`,
      `Intensidade: ${photographic.intensity}% (${getIntensityLabelPt(photographic.intensity)})`,
      `Comandos ativos (${activeCommands.length}): ${activeCommands.join(', ') || 'Nenhum'}`,
      `Proporção: ${photographic.aspectRatio === 'original' ? 'Original' : photographic.aspectRatio}`,
    ];
  }, [activeCommands, mode, photographic]);

  const buildComposePayload = () => ({
    mode,
    commands: activeCommands,
    photographic,
    preservation,
    artisticDirection,
  });

  if (!hasToken) {
    if (inTauri) {
      return (
        <main
          style={{
            maxWidth: '420px',
            margin: '18vh auto',
            padding: '1.5rem',
            background: 'var(--bg-panel)',
            borderRadius: '10px',
            border: '1px solid var(--border)',
            textAlign: 'center',
          }}
        >
          <h1 style={{ marginTop: 0 }}>Nando Image Studio</h1>
          {desktopBootError ? (
            <div className="error-banner">{desktopBootError}</div>
          ) : (
            <p className="meta-text">Inicializando motor local e servidor loopback...</p>
          )}
        </main>
      );
    }

    return (
      <main
        style={{
          maxWidth: '420px',
          margin: '15vh auto',
          padding: '1.5rem',
          background: 'var(--bg-panel)',
          borderRadius: '10px',
          border: '1px solid var(--border)',
        }}
      >
        <h1 style={{ marginTop: 0 }}>Nando Image Studio</h1>
        <p className="meta-text">Informe o token de sessão loopback impresso pela CLI.</p>
        <div className="row">
          <input
            type="password"
            placeholder="Bearer token (>= 24 bytes)"
            value={manualToken}
            onChange={(e) => setManualToken(e.target.value)}
          />
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              transport.setToken(manualToken);
              setHasToken(transport.hasToken());
            }}
          >
            Conectar
          </button>
        </div>
      </main>
    );
  }

  const activeProject = projects.find((p) => p.id === selectedProjectId);

  return (
    <div className="nis-shell">
      <div className="nis-workspace">
        <StudioSidebar
          activeSection={activeSection}
          onSelectSection={setActiveSection}
          studios={studios}
          commands={commands}
          activeCommands={activeCommands}
          onToggleCommand={(cmd) => {
            const res = toggleCommandSelection(activeCommands, cmd, commands);
            setActiveCommands(res.commands);
            setConflictNotice(res.notice);
            setActivePresetId(null);
          }}
          presets={presets}
          activePresetId={activePresetId}
          onApplyPreset={(preset) => {
            setActiveCommands([...preset.commands]);
            setPhotographic({ ...DEFAULT_CLIENT_PHOTOGRAPHIC, ...preset.photographic });
            setPreservation({ ...DEFAULT_CLIENT_PRESERVATION, ...preset.preservation });
            setArtisticDirection(preset.artisticDirection);
            setActivePresetId(preset.id);
            setConflictNotice(null);
          }}
          onDeletePreset={async (presetId) => {
            await transport.deletePreset(presetId);
            setPresets((prev) => prev.filter((p) => p.id !== presetId));
            if (activePresetId === presetId) setActivePresetId(null);
          }}
          projectId={selectedProjectId}
          projects={projects}
          onSelectProject={(projectId) => {
            setSelectedProjectId(projectId);
            void loadProjectAssets(projectId);
          }}
          onCreateProject={async (name) => {
            const created = await transport.createProject(name);
            setProjects((prev) => [created, ...prev]);
            setSelectedProjectId(created.id);
            setAssets([]);
            setSelectionHistory(createSelectionHistory());
            setMode('generate');
          }}
          assets={assets}
          selectedAsset={selectedAsset}
          onSelectAsset={selectAsset}
          onRequestDeleteAsset={(asset, versionNumber) => {
            setDeleteError(null);
            setAssetPendingDelete({ asset, versionNumber });
          }}
          onImportBase64={async (base64) => {
            setErrorBanner(null);
            const imported = await transport.importAssetBase64(selectedProjectId, base64);
            setAssets((prev) => [...prev, imported]);
            selectAsset(imported.id);
          }}
          onPickImageNative={
            inTauri && tauriBridge
              ? async () => {
                  setErrorBanner(null);
                  const picked = await tauriBridge.pickImageFile();
                  if (!picked) return;
                  const imported = await transport.importAssetBase64(selectedProjectId, picked.dataBase64);
                  setAssets((prev) => [...prev, imported]);
                  selectAsset(imported.id);
                }
              : undefined
          }
          onApplySharp={async (assetId, params) => {
            setErrorBanner(null);
            const derived = await transport.applyAdjustments(assetId, params);
            setAssets((prev) => [...prev, derived]);
            selectAsset(derived.id);
          }}
          onExportAsset={async (assetId, filename) => {
            setErrorBanner(null);
            if (inTauri && tauriBridge) {
              const dataBase64 = await transport.fetchAssetBase64(assetId);
              return tauriBridge.saveExportedFile(filename, dataBase64);
            }
            const res = await transport.exportAsset(assetId, filename, true);
            return res.export.exportedPath;
          }}
        />

        <CanvasStage
          projectName={activeProject?.name ?? ''}
          mode={mode}
          onChangeMode={setMode}
          selectedAsset={selectedAsset}
          selectedUrl={selectedAsset ? (blobUrls[selectedAsset.id] ?? null) : null}
          parentAsset={parentAsset}
          parentUrl={parentAsset ? (blobUrls[parentAsset.id] ?? null) : null}
          canUndo={canUndoSelection(selectionHistory)}
          canRedo={canRedoSelection(selectionHistory)}
          onUndo={() => {
            const res = undoSelection(selectionHistory);
            setSelectionHistory(res.state);
          }}
          onRedo={() => {
            const res = redoSelection(selectionHistory);
            setSelectionHistory(res.state);
          }}
          onImportBase64={async (base64) => {
            setErrorBanner(null);
            const imported = await transport.importAssetBase64(selectedProjectId, base64);
            setAssets((prev) => [...prev, imported]);
            selectAsset(imported.id);
          }}
        />

        <RightStudioPanel
          mode={mode}
          activeCommands={activeCommands}
          conflictNotice={conflictNotice}
          onRemoveCommand={(id) => {
            setActiveCommands((prev) => prev.filter((item) => item !== id));
            setActivePresetId(null);
          }}
          photographic={photographic}
          onChangePhotographic={(patch) => setPhotographic((prev) => ({ ...prev, ...patch }))}
          preservation={preservation}
          onChangePreservation={(patch) => setPreservation((prev) => ({ ...prev, ...patch }))}
          artisticDirection={artisticDirection}
          onChangeArtisticDirection={setArtisticDirection}
          summaryBullets={summaryBullets}
          activeJob={activeJob}
          progressMessage={progressMessage}
          onPreviewPrompt={async () => {
            setErrorBanner(null);
            try {
              const composed = await transport.composePrompt(buildComposePayload());
              setComposedPreview(composed.technicalPrompt);
            } catch (err: unknown) {
              setErrorBanner(err instanceof Error ? err.message : 'Erro ao compor prompt técnico.');
            }
          }}
          onCopyPrompt={async () => {
            setErrorBanner(null);
            try {
              const composed = await transport.composePrompt(buildComposePayload());
              if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(composed.technicalPrompt);
              }
              setStatusText('Prompt copiado');
              setTimeout(() => setStatusText('Pronto'), 2000);
            } catch (err: unknown) {
              setErrorBanner(err instanceof Error ? err.message : 'Erro ao copiar prompt técnico.');
            }
          }}
          onOpenSavePreset={() => setSavePresetModalOpen(true)}
          onResetDefaults={() => {
            setActiveCommands([]);
            setActivePresetId(null);
            setConflictNotice(null);
            setPhotographic(DEFAULT_CLIENT_PHOTOGRAPHIC);
            setPreservation(DEFAULT_CLIENT_PRESERVATION);
            setArtisticDirection('');
          }}
          onRender={async () => {
            setErrorBanner(null);
            try {
              const composed = await transport.composePrompt(buildComposePayload());
              setStatusText('Na fila...');
              if (mode === 'edit' && selectedAsset) {
                const job = await transport.enqueueEdit({
                  projectId: selectedProjectId,
                  sourceAssetId: selectedAsset.id,
                  prompt: composed.technicalPrompt,
                  providerId: activeProviderId,
                });
                setActiveJob(job);
              } else {
                const job = await transport.enqueueGenerate({
                  projectId: selectedProjectId,
                  prompt: composed.technicalPrompt,
                  providerId: activeProviderId,
                  transparentBackground: composed.transparentBackground,
                });
                setActiveJob(job);
              }
            } catch (err: unknown) {
              setStatusText('Pronto');
              setErrorBanner(err instanceof Error ? err.message : 'Erro ao iniciar renderização.');
            }
          }}
          onCancelJob={async (jobId) => {
            const cancelled = await transport.cancelJob(jobId);
            setActiveJob(cancelled);
          }}
        />
      </div>

      {errorBanner && (
        <div
          className="error-banner"
          style={{ position: 'fixed', top: '12px', left: '50%', transform: 'translateX(-50%)', zIndex: 120 }}
        >
          {errorBanner}{' '}
          <button
            type="button"
            style={{ marginLeft: '8px', padding: '1px 6px' }}
            onClick={() => setErrorBanner(null)}
          >
            ×
          </button>
        </div>
      )}

      {composedPreview !== null && (
        <div className="modal-backdrop" onClick={() => setComposedPreview(null)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <strong>Prompt Técnico Composto</strong>
              <button type="button" onClick={() => setComposedPreview(null)}>
                Fechar
              </button>
            </div>
            <pre className="prompt-pre">{composedPreview}</pre>
          </div>
        </div>
      )}

      {savePresetModalOpen && (
        <div className="modal-backdrop" onClick={() => setSavePresetModalOpen(false)}>
          <div className="modal-card" style={{ maxWidth: '420px' }} onClick={(e) => e.stopPropagation()}>
            <strong>Salvar Preset Personalizado</strong>
            <input
              type="text"
              placeholder="Nome do preset..."
              value={newPresetName}
              onChange={(e) => setNewPresetName(e.target.value)}
            />
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" onClick={() => setSavePresetModalOpen(false)}>
                Cancelar
              </button>
              <button
                type="button"
                className="btn-primary"
                disabled={!newPresetName.trim()}
                onClick={async () => {
                  const created = await transport.createPreset({
                    name: newPresetName.trim(),
                    commands: activeCommands,
                    photographic,
                    preservation,
                    artisticDirection,
                  });
                  setPresets((prev) => [...prev, created]);
                  setActivePresetId(created.id);
                  setNewPresetName('');
                  setSavePresetModalOpen(false);
                }}
              >
                Salvar
              </button>
            </div>
          </div>
        </div>
      )}

      {assetPendingDelete && (
        <div
          className="modal-backdrop"
          onClick={() => {
            if (!deletingAsset) {
              setDeleteError(null);
              setAssetPendingDelete(null);
            }
          }}
        >
          <div
            className="modal-card"
            style={{ maxWidth: '440px' }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-asset-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header-danger">
              <strong id="delete-asset-modal-title">Excluir edição?</strong>
            </div>
            <div className="modal-item-summary">
              {blobUrls[assetPendingDelete.asset.id] && (
                <img
                  className="modal-item-thumb"
                  src={blobUrls[assetPendingDelete.asset.id]}
                  alt={`Prévia v${assetPendingDelete.versionNumber}`}
                />
              )}
              <div className="modal-item-meta">
                <strong>
                  v{assetPendingDelete.versionNumber} • {formatAssetOriginLabelPt(assetPendingDelete.asset.originKind)}
                </strong>
                <span className="meta-text">
                  {assetPendingDelete.asset.width}×{assetPendingDelete.asset.height} • {assetPendingDelete.asset.mime}
                </span>
                <span className="meta-text">
                  {new Date(assetPendingDelete.asset.createdAt).toLocaleString('pt-BR')}
                </span>
              </div>
            </div>
            <p className="meta-text" style={{ margin: 0 }}>
              {assetPendingDelete.asset.originKind === 'imported'
                ? 'Esta cópia será removida permanentemente do projeto no workspace local. O arquivo original no seu computador permanece intacto e versões derivadas continuam na listagem.'
                : 'Esta edição será removida permanentemente da listagem e do workspace local. Outras versões do projeto continuam preservadas.'}
            </p>
            {deleteError && <div className="error-banner">{deleteError}</div>}
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                disabled={deletingAsset}
                onClick={() => {
                  setDeleteError(null);
                  setAssetPendingDelete(null);
                }}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn-danger-solid"
                disabled={deletingAsset}
                onClick={() => void handleConfirmDeleteAsset()}
              >
                {deletingAsset ? 'Excluindo...' : 'Excluir permanentemente'}
              </button>
            </div>
          </div>
        </div>
      )}

      <AccountsModal
        open={accountsModalOpen}
        isOnboarding={accountsModalIsOnboarding}
        inTauri={inTauri}
        providers={providers}
        onClose={() => setAccountsModalOpen(false)}
        onContinueOffline={async () => {
          await transport.updateSettings({ onboardingDismissed: true });
          setAccountsModalOpen(false);
          setAccountsModalIsOnboarding(false);
        }}
        onOpenExternalUrl={async (url) => {
          if (tauriBridge) {
            await tauriBridge.openExternalUrl(url);
          } else {
            window.open(url, '_blank', 'noopener,noreferrer');
          }
        }}
        onConnectCodex={async () => {
          const auth = await transport.startProviderAuth('codex-app-server');
          setProviders((prev) =>
            prev.map((p) =>
              p.id === auth.providerId ? { ...p, installed: auth.installed, account: auth.account } : p,
            ),
          );
          if (auth.account.authenticated) {
            setAccount(auth.account);
          }
        }}
        onDisconnectCodex={async () => {
          const auth = await transport.logoutProvider('codex-app-server');
          setProviders((prev) =>
            prev.map((p) =>
              p.id === auth.providerId ? { ...p, installed: auth.installed, account: auth.account } : p,
            ),
          );
        }}
        onConnectGemini={async (apiKey) => {
          if (inTauri && tauriBridge) {
            await tauriBridge.setSecret('gemini_api_key', apiKey);
          }
          const auth = await transport.startProviderAuth('google-gemini', { apiKey });
          setProviders((prev) =>
            prev.map((p) =>
              p.id === auth.providerId ? { ...p, installed: auth.installed, account: auth.account } : p,
            ),
          );
          if (auth.account.authenticated) {
            setAccount(auth.account);
          }
        }}
        onDisconnectGemini={async () => {
          if (inTauri && tauriBridge) {
            await tauriBridge.deleteSecret('gemini_api_key');
          }
          const auth = await transport.logoutProvider('google-gemini');
          setProviders((prev) =>
            prev.map((p) =>
              p.id === auth.providerId ? { ...p, installed: auth.installed, account: auth.account } : p,
            ),
          );
        }}
      />

      <StatusBar
        providers={providers}
        activeProviderId={activeProviderId}
        onChangeProvider={async (providerId) => {
          setActiveProviderId(providerId);
          await transport.updateSettings({ activeProviderId: providerId });
        }}
        onOpenAccounts={() => {
          setAccountsModalIsOnboarding(false);
          setAccountsModalOpen(true);
        }}
        account={account}
        statusText={statusText}
        sseConnected={sseConnected}
      />
    </div>
  );
}
