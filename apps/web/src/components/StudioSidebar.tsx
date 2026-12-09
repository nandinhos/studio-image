import { useState, type ChangeEvent, type DragEvent } from 'react';
import type {
  AssetRecord,
  DeterministicAdjustmentParams,
  ProjectRecord,
  SidebarSectionId,
  SmartPresetRecord,
  StudioCommandDefinition,
  StudioCommandId,
  StudioGroupDefinition,
} from '@nando/contracts';
import { formatAssetOriginLabelPt } from '../state/nis-state.js';

export interface StudioSidebarProps {
  readonly activeSection: SidebarSectionId;
  readonly onSelectSection: (section: SidebarSectionId) => void;
  readonly studios: readonly StudioGroupDefinition[];
  readonly commands: readonly StudioCommandDefinition[];
  readonly activeCommands: readonly StudioCommandId[];
  readonly onToggleCommand: (cmd: StudioCommandDefinition) => void;
  readonly presets: readonly SmartPresetRecord[];
  readonly activePresetId: string | null;
  readonly onApplyPreset: (preset: SmartPresetRecord) => void;
  readonly onDeletePreset: (presetId: string) => Promise<void>;
  readonly projectId: string;
  readonly projects: readonly ProjectRecord[];
  readonly onSelectProject: (projectId: string) => void;
  readonly onCreateProject: (name: string) => Promise<void>;
  readonly assets: readonly AssetRecord[];
  readonly selectedAsset: AssetRecord | null;
  readonly onSelectAsset: (assetId: string) => void;
  readonly onRequestDeleteAsset: (asset: AssetRecord, versionNumber: number) => void;
  readonly onImportBase64: (base64: string) => Promise<void>;
  readonly onPickImageNative?: () => Promise<void>;
  readonly onApplySharp: (assetId: string, params: DeterministicAdjustmentParams) => Promise<void>;
  readonly onExportAsset: (assetId: string, filename: string) => Promise<string | null>;
}

const RAIL_SECTIONS: readonly { readonly id: SidebarSectionId; readonly label: string; readonly icon: string }[] = [
  { id: 'upload', label: 'Upload', icon: '⬆' },
  { id: 'edit', label: 'Edição', icon: '✎' },
  { id: 'camera', label: 'Câmera', icon: '⌖' },
  { id: 'styles', label: 'Estilos', icon: '✦' },
  { id: 'lights', label: 'Luzes', icon: '☼' },
  { id: 'layers', label: 'Camadas', icon: '❐' },
  { id: 'projects', label: 'Projetos', icon: '▤' },
];

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Falha ao ler arquivo de imagem.'));
    };
    reader.onerror = () => reject(reader.error ?? new Error('Erro ao ler imagem.'));
    reader.readAsDataURL(file);
  });
}

export function StudioSidebar(props: StudioSidebarProps) {
  const [dragging, setDragging] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [exportFilename, setExportFilename] = useState('studio-export.png');
  const [exportMsg, setExportMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Sharp offline controls
  const [brightness, setBrightness] = useState(1.0);
  const [contrast, setContrast] = useState(1.0);
  const [saturation, setSaturation] = useState(1.0);
  const [rotate, setRotate] = useState(0);
  const [flipHorizontal, setFlipHorizontal] = useState(false);
  const [overlayText, setOverlayText] = useState('');
  const [outputFormat, setOutputFormat] = useState<'png' | 'jpeg' | 'webp'>('png');

  const activeSet = new Set(props.activeCommands);

  const handleFileImport = async (file: File | undefined) => {
    if (!file || !props.projectId) return;
    setBusy(true);
    try {
      const dataUrl = await readFileAsDataUrl(file);
      await props.onImportBase64(dataUrl);
    } finally {
      setBusy(false);
    }
  };

  const handleFileInput = async (e: ChangeEvent<HTMLInputElement>) => {
    await handleFileImport(e.target.files?.[0]);
    e.target.value = '';
  };

  const handleDrop = async (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setDragging(false);
    await handleFileImport(e.dataTransfer.files?.[0]);
  };

  const renderCommandCards = (studioIds: readonly string[]) => {
    const filteredGroups = props.studios.filter((g) => studioIds.includes(g.id));
    return (
      <>
        <div className="notice-subtle">
          Cards são referências estéticas; instruções são aplicadas pelo motor generativo.
        </div>
        {filteredGroups.map((group) => {
          const groupCommands = props.commands.filter((c) => c.studio === group.id);
          return (
            <div key={group.id} className="section-block">
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <h3 className="section-title">{group.label}</h3>
                {group.exclusive && <span className="meta-text">Máx. 1</span>}
              </div>
              <div className="command-grid">
                {groupCommands.map((cmd) => {
                  const isSelected = activeSet.has(cmd.id);
                  return (
                    <button
                      key={cmd.id}
                      type="button"
                      className={`command-card ${isSelected ? 'active' : ''}`}
                      onClick={() => props.onToggleCommand(cmd)}
                    >
                      <div className="command-card-top">
                        <span className="preview-tag" style={{ background: cmd.visualAccent }}>
                          {cmd.visualPreviewTag}
                        </span>
                        <span className="meta-text">{isSelected ? 'Ativo' : cmd.id}</span>
                      </div>
                      <strong>{cmd.label}</strong>
                      <span className="meta-text">{cmd.shortDescription}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </>
    );
  };

  return (
    <>
      <nav className="nis-rail" aria-label="Estúdios NIS">
        <div className="rail-brand" title="Nando Image Studio">
          NIS
        </div>
        {RAIL_SECTIONS.map((sec) => (
          <button
            key={sec.id}
            type="button"
            className={`rail-btn ${props.activeSection === sec.id ? 'active' : ''}`}
            onClick={() => props.onSelectSection(sec.id)}
          >
            <span className="rail-icon">{sec.icon}</span>
            <span>{sec.label}</span>
          </button>
        ))}
      </nav>

      <aside className="nis-drawer">
        {props.activeSection === 'upload' && (
          <div className="section-block">
            <h2 className="section-title">Upload de Imagem</h2>
            <label
              className={`dropzone ${dragging ? 'dragover' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => void handleDrop(e)}
            >
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                hidden
                disabled={!props.projectId || busy}
                onChange={(e) => void handleFileInput(e)}
              />
              <strong>Arraste uma foto ou clique aqui</strong>
              <p className="meta-text" style={{ margin: '6px 0 0 0' }}>
                PNG, JPEG ou WebP. O original é preservado bit-a-bit (SHA-256).
              </p>
            </label>
            {props.onPickImageNative && (
              <button
                type="button"
                className="btn-primary"
                disabled={!props.projectId || busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await props.onPickImageNative?.();
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Escolher imagem (diálogo nativo)
              </button>
            )}
          </div>
        )}

        {props.activeSection === 'edit' && (
          <>
            {renderCommandCards(['professional'])}
            <div className="section-block">
              <h3 className="section-title">Ajustes Sharp Offline</h3>
              <label className="slider-field">
                <div className="slider-header">
                  <span>Brilho</span>
                  <span>{brightness.toFixed(2)}</span>
                </div>
                <input type="range" min={0.2} max={2.2} step={0.05} value={brightness} onChange={(e) => setBrightness(Number(e.target.value))} />
              </label>
              <label className="slider-field">
                <div className="slider-header">
                  <span>Contraste</span>
                  <span>{contrast.toFixed(2)}</span>
                </div>
                <input type="range" min={0.2} max={2.2} step={0.05} value={contrast} onChange={(e) => setContrast(Number(e.target.value))} />
              </label>
              <label className="slider-field">
                <div className="slider-header">
                  <span>Saturação</span>
                  <span>{saturation.toFixed(2)}</span>
                </div>
                <input type="range" min={0} max={2.5} step={0.05} value={saturation} onChange={(e) => setSaturation(Number(e.target.value))} />
              </label>
              <div className="row">
                <select value={rotate} onChange={(e) => setRotate(Number(e.target.value))}>
                  <option value={0}>0°</option>
                  <option value={90}>90°</option>
                  <option value={180}>180°</option>
                  <option value={270}>270°</option>
                </select>
                <select value={outputFormat} onChange={(e) => setOutputFormat(e.target.value as 'png' | 'jpeg' | 'webp')}>
                  <option value="png">PNG</option>
                  <option value="jpeg">JPEG</option>
                  <option value="webp">WebP</option>
                </select>
              </div>
              <label className="row meta-text">
                <input type="checkbox" checked={flipHorizontal} onChange={(e) => setFlipHorizontal(e.target.checked)} />
                Espelhar horizontalmente
              </label>
              <input type="text" placeholder="Texto SVG opcional" value={overlayText} onChange={(e) => setOverlayText(e.target.value)} />
              <button
                type="button"
                disabled={!props.selectedAsset || busy}
                onClick={async () => {
                  if (!props.selectedAsset) return;
                  setBusy(true);
                  try {
                    await props.onApplySharp(props.selectedAsset.id, {
                      brightness,
                      contrast,
                      saturation,
                      rotate,
                      flipHorizontal,
                      outputFormat,
                      ...(overlayText.trim() ? { textOverlay: { text: overlayText.trim() } } : {}),
                    });
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                Aplicar Sharp Local
              </button>
            </div>
          </>
        )}

        {props.activeSection === 'camera' && renderCommandCards(['camera'])}

        {props.activeSection === 'styles' && (
          <>
            <div className="section-block">
              <h3 className="section-title">Presets Inteligentes ({props.presets.length})</h3>
              <div className="command-grid">
                {props.presets.map((preset) => (
                  <div
                    key={preset.id}
                    className={`preset-card ${props.activePresetId === preset.id ? 'active' : ''}`}
                  >
                    <div className="row" style={{ justifyContent: 'space-between' }}>
                      <button
                        type="button"
                        style={{ border: 'none', background: 'transparent', padding: 0, textAlign: 'left', flex: 1 }}
                        onClick={() => props.onApplyPreset(preset)}
                      >
                        <strong>{preset.name}</strong>
                      </button>
                      {!preset.builtIn && (
                        <button
                          type="button"
                          className="btn-danger"
                          style={{ padding: '2px 6px', fontSize: '0.68rem' }}
                          onClick={() => void props.onDeletePreset(preset.id)}
                        >
                          Excluir
                        </button>
                      )}
                    </div>
                    <span className="meta-text">
                      {preset.commands.length} efeitos • {preset.description}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            {renderCommandCards(['creative', 'product', 'architecture', 'social'])}
          </>
        )}

        {props.activeSection === 'lights' && renderCommandCards(['lighting'])}

        {props.activeSection === 'layers' && renderCommandCards(['composition'])}

        {props.activeSection === 'projects' && (
          <>
            <div className="section-block">
              <h3 className="section-title">Projeto Ativo</h3>
              <select value={props.projectId} onChange={(e) => props.onSelectProject(e.target.value)}>
                {props.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <div className="row">
                <input
                  type="text"
                  placeholder="Novo projeto..."
                  value={newProjectName}
                  onChange={(e) => setNewProjectName(e.target.value)}
                />
                <button
                  type="button"
                  disabled={!newProjectName.trim() || busy}
                  onClick={async () => {
                    const name = newProjectName.trim();
                    if (!name) return;
                    setBusy(true);
                    try {
                      await props.onCreateProject(name);
                      setNewProjectName('');
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Criar
                </button>
              </div>
            </div>

            <div className="section-block">
              <h3 className="section-title">Exportar (PNG / JPEG / WebP)</h3>
              <div className="row">
                <input
                  type="text"
                  value={exportFilename}
                  onChange={(e) => setExportFilename(e.target.value)}
                  placeholder="arquivo.png"
                />
                <button
                  type="button"
                  disabled={!props.selectedAsset || !exportFilename.trim() || busy}
                  onClick={async () => {
                    if (!props.selectedAsset) return;
                    setBusy(true);
                    try {
                      const exportedPath = await props.onExportAsset(props.selectedAsset.id, exportFilename.trim());
                      if (exportedPath) {
                        setExportMsg(`Exportado: ${exportedPath}`);
                      }
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Exportar
                </button>
              </div>
              {exportMsg && <span className="meta-text">{exportMsg}</span>}
            </div>

            <div className="section-block">
              <h3 className="section-title">Histórico de Renderizações ({props.assets.length})</h3>
              {props.assets.length === 0 ? (
                <span className="meta-text">Nenhuma edição neste projeto ainda.</span>
              ) : (
                <div className="history-list">
                  {props.assets.map((asset, idx) => (
                    <div
                      key={asset.id}
                      className={`history-item ${props.selectedAsset?.id === asset.id ? 'history-item-active' : ''}`}
                    >
                      <button
                        type="button"
                        className="history-item-select"
                        onClick={() => props.onSelectAsset(asset.id)}
                      >
                        <strong>
                          v{idx + 1} • {formatAssetOriginLabelPt(asset.originKind)}
                        </strong>
                        <span className="meta-text">
                          {asset.width}×{asset.height} • {asset.mime}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="btn-danger history-item-delete"
                        aria-label={`Excluir versão v${idx + 1}`}
                        title="Excluir edição"
                        onClick={() => props.onRequestDeleteAsset(asset, idx + 1)}
                      >
                        Excluir
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </aside>
    </>
  );
}
