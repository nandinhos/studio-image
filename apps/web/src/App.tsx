import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AccountStatus,
  AssetRecord,
  DeterministicAdjustmentParams,
  JobRecord,
  ProjectRecord,
  ProviderModelInfo,
} from '@nando/contracts';
import { CanvasStage } from './components/CanvasStage.js';
import { InspectorPanel } from './components/InspectorPanel.js';
import { PromptPanel } from './components/PromptPanel.js';
import { TopBar } from './components/TopBar.js';
import { WebHttpTransport } from './transport/web-http-transport.js';

export function App() {
  const transport = useMemo(() => new WebHttpTransport(), []);

  const [hasToken, setHasToken] = useState(() => transport.hasToken());
  const [manualToken, setManualToken] = useState('');
  const [account, setAccount] = useState<AccountStatus | null>(null);
  const [models, setModels] = useState<readonly ProviderModelInfo[]>([]);
  const [selectedModel, setSelectedModel] = useState('');
  const [projects, setProjects] = useState<readonly ProjectRecord[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [assets, setAssets] = useState<readonly AssetRecord[]>([]);
  const [selectedAssetId, setSelectedAssetId] = useState('');
  const [activeJob, setActiveJob] = useState<JobRecord | null>(null);
  const [progressMessage, setProgressMessage] = useState<string | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [blobUrls, setBlobUrls] = useState<Record<string, string>>({});

  const blobCacheRef = useRef<Record<string, string>>({});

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
    async (projectId: string, preferredAssetId?: string) => {
      if (!projectId) {
        setAssets([]);
        setSelectedAssetId('');
        return;
      }
      const history = await transport.getProjectHistory(projectId);
      setAssets(history.assets);
      const targetId =
        preferredAssetId ??
        (history.assets.length > 0 ? history.assets[history.assets.length - 1]!.id : '');
      if (targetId) {
        setSelectedAssetId(targetId);
      }
    },
    [transport],
  );

  const bootstrap = useCallback(async () => {
    if (!transport.hasToken()) return;
    setErrorBanner(null);
    try {
      const [overview, loadedProjects] = await Promise.all([
        transport.getAccountOverview(),
        transport.listProjects(),
      ]);
      setAccount(overview.account);
      setModels(overview.models);
      setProjects(loadedProjects);

      const firstProjectId = loadedProjects[0]?.id ?? '';
      setSelectedProjectId(firstProjectId);
      if (firstProjectId) {
        await loadProjectAssets(firstProjectId);
      }
    } catch (err: unknown) {
      setErrorBanner(err instanceof Error ? err.message : 'Falha ao conectar ao backend local.');
    }
  }, [loadProjectAssets, transport]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    if (!hasToken) return;
    setSseConnected(true);
    const unsub = transport.subscribeEvents((event) => {
      if (event.type === 'account.rateLimits.updated') {
        setAccount((prev) => (prev ? { ...prev, rateLimits: event.rateLimits } : prev));
        return;
      }
      if (event.type === 'job.started') {
        setProgressMessage('Turno Codex iniciado...');
        return;
      }
      if (event.type === 'job.progress') {
        setProgressMessage(`${event.phase}: ${event.message}`);
        return;
      }
      if (event.type === 'job.completed') {
        setProgressMessage(null);
        setActiveJob((prev) => (prev && prev.id === event.jobId ? { ...prev, status: 'completed' } : prev));
        setAssets((prev) => {
          const exists = prev.some((a) => a.id === event.asset.id);
          return exists ? prev : [...prev, event.asset];
        });
        setSelectedAssetId(event.asset.id);
        return;
      }
      if (event.type === 'job.cancelled') {
        setProgressMessage('Job cancelado.');
        setActiveJob((prev) => (prev && prev.id === event.jobId ? { ...prev, status: 'cancelled' } : prev));
        return;
      }
      if (event.type === 'job.failed') {
        setProgressMessage(null);
        setErrorBanner(`${event.errorCode}: ${event.message}`);
        setActiveJob((prev) => (prev && prev.id === event.jobId ? { ...prev, status: 'failed' } : prev));
      }
    });

    return () => {
      unsub();
      setSseConnected(false);
    };
  }, [hasToken, transport]);

  const selectedAsset = useMemo(
    () => assets.find((a) => a.id === selectedAssetId) ?? null,
    [assets, selectedAssetId],
  );

  const parentAsset = useMemo(
    () => (selectedAsset?.parentAssetId ? assets.find((a) => a.id === selectedAsset.parentAssetId) ?? null : null),
    [assets, selectedAsset],
  );

  useEffect(() => {
    if (selectedAsset) {
      void loadAssetBlob(selectedAsset.id);
    }
    if (parentAsset) {
      void loadAssetBlob(parentAsset.id);
    }
  }, [loadAssetBlob, parentAsset, selectedAsset]);

  useEffect(() => {
    return () => {
      for (const url of Object.values(blobCacheRef.current)) {
        URL.revokeObjectURL(url);
      }
    };
  }, []);

  if (!hasToken) {
    return (
      <main style={{ maxWidth: '420px', margin: '15vh auto', padding: '1.5rem', background: 'var(--surface)', borderRadius: '8px', border: '1px solid var(--border)' }}>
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

  return (
    <div className="studio-shell">
      <TopBar
        account={account}
        models={models}
        selectedModel={selectedModel}
        onSelectModel={setSelectedModel}
        projects={projects}
        selectedProjectId={selectedProjectId}
        onSelectProject={(projectId) => {
          setSelectedProjectId(projectId);
          void loadProjectAssets(projectId);
        }}
        onCreateProject={async (name) => {
          const created = await transport.createProject(name);
          setProjects((prev) => [created, ...prev]);
          setSelectedProjectId(created.id);
          setAssets([]);
          setSelectedAssetId('');
        }}
        sseConnected={sseConnected}
      />

      {errorBanner && (
        <div className="error-banner" style={{ margin: '0.4rem 1rem' }}>
          {errorBanner}
        </div>
      )}

      <main className="studio-workspace">
        <PromptPanel
          projectId={selectedProjectId}
          selectedAsset={selectedAsset}
          activeJob={activeJob}
          progressMessage={progressMessage}
          onImportFile={async (base64) => {
            setErrorBanner(null);
            const imported = await transport.importAssetBase64(selectedProjectId, base64);
            setAssets((prev) => [...prev, imported]);
            setSelectedAssetId(imported.id);
          }}
          onGenerate={async (prompt, transparentBackground) => {
            setErrorBanner(null);
            const job = await transport.enqueueGenerate({
              projectId: selectedProjectId,
              prompt,
              model: selectedModel || undefined,
              transparentBackground,
            });
            setActiveJob(job);
            setProgressMessage('Job na fila...');
          }}
          onEditWithAi={async (assetId, prompt) => {
            setErrorBanner(null);
            const job = await transport.enqueueEdit({
              projectId: selectedProjectId,
              sourceAssetId: assetId,
              prompt,
              model: selectedModel || undefined,
            });
            setActiveJob(job);
            setProgressMessage('Edição IA na fila...');
          }}
          onCancelJob={async (jobId) => {
            const cancelled = await transport.cancelJob(jobId);
            setActiveJob(cancelled);
          }}
        />

        <CanvasStage
          selectedAsset={selectedAsset}
          selectedUrl={selectedAsset ? (blobUrls[selectedAsset.id] ?? null) : null}
          parentAsset={parentAsset}
          parentUrl={parentAsset ? (blobUrls[parentAsset.id] ?? null) : null}
        />

        <InspectorPanel
          selectedAsset={selectedAsset}
          assets={assets}
          onSelectAsset={setSelectedAssetId}
          onApplyAdjustments={async (assetId: string, params: DeterministicAdjustmentParams) => {
            setErrorBanner(null);
            const derived = await transport.applyAdjustments(assetId, params);
            setAssets((prev) => [...prev, derived]);
            setSelectedAssetId(derived.id);
          }}
          onExportAsset={async (assetId: string, destinationPath: string) => {
            setErrorBanner(null);
            const res = await transport.exportAsset(assetId, destinationPath, true);
            return res.export.exportedPath;
          }}
        />
      </main>
    </div>
  );
}
