import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  AssetRecord,
  JobRecord,
  PhotographicParams,
  PreservationProtocol,
  SidebarSectionId,
  StudioCommandId,
} from '@nando/contracts';
import { AccountsModal } from './components/AccountsModal.js';
import { CanvasStage } from './components/CanvasStage.js';
import { RightStudioPanel } from './components/RightStudioPanel.js';
import { StatusBar } from './components/StatusBar.js';
import { ComposedPromptModal, DeleteAssetModal, SavePresetModal } from './components/StudioModals.js';
import { StudioSidebar } from './components/StudioSidebar.js';
import { useStudioEvents } from './hooks/useStudioEvents.js';
import { useStudioSession } from './hooks/useStudioSession.js';
import {
  DEFAULT_CLIENT_PHOTOGRAPHIC,
  DEFAULT_CLIENT_PRESERVATION,
  canRedoSelection,
  canUndoSelection,
  createSelectionHistory,
  getIntensityLabelPt,
  redoSelection,
  removeAssetFromSelectionHistory,
  toggleCommandSelection,
  undoSelection,
} from './state/nis-state.js';

export function App() {
  const [manualToken, setManualToken] = useState('');
  const [activeSection, setActiveSection] = useState<SidebarSectionId>('styles');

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

  const openOnboarding = useCallback(() => {
    setAccountsModalIsOnboarding(true);
    setAccountsModalOpen(true);
  }, []);

  const session = useStudioSession({
    onModeChange: setMode,
    onOpenOnboarding: openOnboarding,
    onError: setErrorBanner,
  });

  const sseConnected = useStudioEvents({
    hasToken: session.hasToken,
    transport: session.transport,
    activeProviderId: session.activeProviderId,
    selectAsset: session.selectAsset,
    setAccount: session.setAccount,
    setProviders: session.setProviders,
    setAssets: session.setAssets,
    setActiveJob,
    setStatusText,
    setProgressMessage,
    setErrorBanner,
  });

  useEffect(() => {
    if (assetPendingDelete) {
      void session.loadAssetBlob(assetPendingDelete.asset.id);
    }
  }, [assetPendingDelete, session.loadAssetBlob]);

  const handleConfirmDeleteAsset = useCallback(async () => {
    if (!assetPendingDelete || deletingAsset) return;
    const target = assetPendingDelete;
    setDeletingAsset(true);
    setDeleteError(null);
    setErrorBanner(null);

    try {
      await session.transport.deleteAsset(target.asset.id);
      session.revokeAssetBlob(target.asset.id);

      const history = await session.transport.getProjectHistory(session.selectedProjectId);
      const remainingAssets = history.assets;
      const fallbackAsset =
        session.selectedAssetId === target.asset.id
          ? remainingAssets[Math.max(0, Math.min(target.versionNumber - 2, remainingAssets.length - 1))] ??
            remainingAssets[remainingAssets.length - 1] ??
            null
          : remainingAssets.find((a) => a.id === session.selectedAssetId) ?? null;

      session.setAssets(remainingAssets);
      session.setSelectionHistory((prev) =>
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
  }, [assetPendingDelete, deletingAsset, session]);

  const summaryBullets = useMemo(
    () => [
      `Modo: ${mode === 'edit' ? 'Edição de imagem' : 'Geração nova'}`,
      `Intensidade: ${photographic.intensity}% (${getIntensityLabelPt(photographic.intensity)})`,
      `Comandos ativos (${activeCommands.length}): ${activeCommands.join(', ') || 'Nenhum'}`,
      `Proporção: ${photographic.aspectRatio === 'original' ? 'Original' : photographic.aspectRatio}`,
    ],
    [activeCommands, mode, photographic],
  );

  const buildComposePayload = () => ({
    mode,
    commands: activeCommands,
    photographic,
    preservation,
    artisticDirection,
  });

  if (!session.hasToken) {
    if (session.inTauri) {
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
          {session.desktopBootError ? (
            <div className="error-banner">{session.desktopBootError}</div>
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
              session.transport.setToken(manualToken);
              session.setHasToken(session.transport.hasToken());
            }}
          >
            Conectar
          </button>
        </div>
      </main>
    );
  }

  const activeProject = session.projects.find((p) => p.id === session.selectedProjectId);

  return (
    <div className="nis-shell">
      <div className="nis-workspace">
        <StudioSidebar
          activeSection={activeSection}
          onSelectSection={setActiveSection}
          studios={session.studios}
          commands={session.commands}
          activeCommands={activeCommands}
          onToggleCommand={(cmd) => {
            const res = toggleCommandSelection(activeCommands, cmd, session.commands);
            setActiveCommands(res.commands);
            setConflictNotice(res.notice);
            setActivePresetId(null);
          }}
          presets={session.presets}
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
            await session.transport.deletePreset(presetId);
            session.setPresets((prev) => prev.filter((p) => p.id !== presetId));
            if (activePresetId === presetId) setActivePresetId(null);
          }}
          projectId={session.selectedProjectId}
          projects={session.projects}
          onSelectProject={(projectId) => {
            session.setSelectedProjectId(projectId);
            void session.loadProjectAssets(projectId);
          }}
          onCreateProject={async (name) => {
            const created = await session.transport.createProject(name);
            session.setProjects((prev) => [created, ...prev]);
            session.setSelectedProjectId(created.id);
            session.setAssets([]);
            session.setSelectionHistory(createSelectionHistory());
            setMode('generate');
          }}
          assets={session.assets}
          selectedAsset={session.selectedAsset}
          onSelectAsset={session.selectAsset}
          onRequestDeleteAsset={(asset, versionNumber) => {
            setDeleteError(null);
            setAssetPendingDelete({ asset, versionNumber });
          }}
          onImportBase64={async (base64) => {
            setErrorBanner(null);
            const imported = await session.transport.importAssetBase64(session.selectedProjectId, base64);
            session.setAssets((prev) => [...prev, imported]);
            session.selectAsset(imported.id);
          }}
          onPickImageNative={
            session.inTauri && session.tauriBridge
              ? async () => {
                  setErrorBanner(null);
                  const picked = await session.tauriBridge!.pickImageFile();
                  if (!picked) return;
                  const imported = await session.transport.importAssetBase64(
                    session.selectedProjectId,
                    picked.dataBase64,
                  );
                  session.setAssets((prev) => [...prev, imported]);
                  session.selectAsset(imported.id);
                }
              : undefined
          }
          onApplySharp={async (assetId, params) => {
            setErrorBanner(null);
            const derived = await session.transport.applyAdjustments(assetId, params);
            session.setAssets((prev) => [...prev, derived]);
            session.selectAsset(derived.id);
          }}
          onExportAsset={async (assetId, filename) => {
            setErrorBanner(null);
            if (session.inTauri && session.tauriBridge) {
              const dataBase64 = await session.transport.fetchAssetBase64(assetId);
              return session.tauriBridge.saveExportedFile(filename, dataBase64);
            }
            const res = await session.transport.exportAsset(assetId, filename, true);
            return res.export.exportedPath;
          }}
        />

        <CanvasStage
          projectName={activeProject?.name ?? ''}
          mode={mode}
          onChangeMode={setMode}
          selectedAsset={session.selectedAsset}
          selectedUrl={session.selectedAsset ? (session.blobUrls[session.selectedAsset.id] ?? null) : null}
          parentAsset={session.parentAsset}
          parentUrl={session.parentAsset ? (session.blobUrls[session.parentAsset.id] ?? null) : null}
          canUndo={canUndoSelection(session.selectionHistory)}
          canRedo={canRedoSelection(session.selectionHistory)}
          onUndo={() => session.setSelectionHistory(undoSelection(session.selectionHistory).state)}
          onRedo={() => session.setSelectionHistory(redoSelection(session.selectionHistory).state)}
          onImportBase64={async (base64) => {
            setErrorBanner(null);
            const imported = await session.transport.importAssetBase64(session.selectedProjectId, base64);
            session.setAssets((prev) => [...prev, imported]);
            session.selectAsset(imported.id);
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
              const composed = await session.transport.composePrompt(buildComposePayload());
              setComposedPreview(composed.technicalPrompt);
            } catch (err: unknown) {
              setErrorBanner(err instanceof Error ? err.message : 'Erro ao compor prompt técnico.');
            }
          }}
          onCopyPrompt={async () => {
            setErrorBanner(null);
            try {
              const composed = await session.transport.composePrompt(buildComposePayload());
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
              const composed = await session.transport.composePrompt(buildComposePayload());
              setStatusText('Na fila...');
              if (mode === 'edit' && session.selectedAsset) {
                const job = await session.transport.enqueueEdit({
                  projectId: session.selectedProjectId,
                  sourceAssetId: session.selectedAsset.id,
                  prompt: composed.technicalPrompt,
                  providerId: session.activeProviderId,
                });
                setActiveJob(job);
              } else {
                const job = await session.transport.enqueueGenerate({
                  projectId: session.selectedProjectId,
                  prompt: composed.technicalPrompt,
                  providerId: session.activeProviderId,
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
            const cancelled = await session.transport.cancelJob(jobId);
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

      <ComposedPromptModal prompt={composedPreview} onClose={() => setComposedPreview(null)} />

      <SavePresetModal
        open={savePresetModalOpen}
        presetName={newPresetName}
        onChangePresetName={setNewPresetName}
        onClose={() => setSavePresetModalOpen(false)}
        onSave={async () => {
          const created = await session.transport.createPreset({
            name: newPresetName.trim(),
            commands: activeCommands,
            photographic,
            preservation,
            artisticDirection,
          });
          session.setPresets((prev) => [...prev, created]);
          setActivePresetId(created.id);
          setNewPresetName('');
          setSavePresetModalOpen(false);
        }}
      />

      <DeleteAssetModal
        pending={assetPendingDelete}
        previewUrl={assetPendingDelete ? session.blobUrls[assetPendingDelete.asset.id] : undefined}
        deleting={deletingAsset}
        error={deleteError}
        onCancel={() => {
          setDeleteError(null);
          setAssetPendingDelete(null);
        }}
        onConfirm={handleConfirmDeleteAsset}
      />

      <AccountsModal
        open={accountsModalOpen}
        isOnboarding={accountsModalIsOnboarding}
        inTauri={session.inTauri}
        providers={session.providers}
        onClose={() => setAccountsModalOpen(false)}
        onContinueOffline={async () => {
          await session.transport.updateSettings({ onboardingDismissed: true });
          setAccountsModalOpen(false);
          setAccountsModalIsOnboarding(false);
        }}
        onOpenExternalUrl={async (url) => {
          if (session.tauriBridge) {
            await session.tauriBridge.openExternalUrl(url);
          } else {
            window.open(url, '_blank', 'noopener,noreferrer');
          }
        }}
        onConnectCodex={async () => {
          const auth = await session.transport.startProviderAuth('codex-app-server');
          session.setProviders((prev) =>
            prev.map((p) =>
              p.id === auth.providerId ? { ...p, installed: auth.installed, account: auth.account } : p,
            ),
          );
          if (auth.account.authenticated) {
            session.setAccount(auth.account);
          }
        }}
        onDisconnectCodex={async () => {
          const auth = await session.transport.logoutProvider('codex-app-server');
          session.setProviders((prev) =>
            prev.map((p) =>
              p.id === auth.providerId ? { ...p, installed: auth.installed, account: auth.account } : p,
            ),
          );
        }}
        onConnectGemini={async (apiKey) => {
          if (session.inTauri && session.tauriBridge) {
            await session.tauriBridge.setSecret('gemini_api_key', apiKey);
          }
          const auth = await session.transport.startProviderAuth('google-gemini', { apiKey });
          session.setProviders((prev) =>
            prev.map((p) =>
              p.id === auth.providerId ? { ...p, installed: auth.installed, account: auth.account } : p,
            ),
          );
          if (auth.account.authenticated) {
            session.setAccount(auth.account);
          }
        }}
        onDisconnectGemini={async () => {
          if (session.inTauri && session.tauriBridge) {
            await session.tauriBridge.deleteSecret('gemini_api_key');
          }
          const auth = await session.transport.logoutProvider('google-gemini');
          session.setProviders((prev) =>
            prev.map((p) =>
              p.id === auth.providerId ? { ...p, installed: auth.installed, account: auth.account } : p,
            ),
          );
        }}
      />

      <StatusBar
        providers={session.providers}
        activeProviderId={session.activeProviderId}
        onChangeProvider={async (providerId) => {
          session.setActiveProviderId(providerId);
          await session.transport.updateSettings({ activeProviderId: providerId });
        }}
        onOpenAccounts={() => {
          setAccountsModalIsOnboarding(false);
          setAccountsModalOpen(true);
        }}
        account={session.account}
        statusText={statusText}
        sseConnected={sseConnected}
      />
    </div>
  );
}
