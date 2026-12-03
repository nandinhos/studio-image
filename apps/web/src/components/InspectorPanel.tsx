import { useState } from 'react';
import type { AssetRecord, DeterministicAdjustmentParams } from '@nando/contracts';

export interface InspectorPanelProps {
  readonly selectedAsset: AssetRecord | null;
  readonly assets: readonly AssetRecord[];
  readonly onSelectAsset: (assetId: string) => void;
  readonly onApplyAdjustments: (assetId: string, params: DeterministicAdjustmentParams) => Promise<void>;
  readonly onExportAsset: (assetId: string, destinationPath: string) => Promise<string>;
}

export function InspectorPanel(props: InspectorPanelProps) {
  const [brightness, setBrightness] = useState(1.0);
  const [contrast, setContrast] = useState(1.0);
  const [saturation, setSaturation] = useState(1.0);
  const [rotate, setRotate] = useState(0);
  const [flipHorizontal, setFlipHorizontal] = useState(false);
  const [overlayText, setOverlayText] = useState('');
  const [outputFormat, setOutputFormat] = useState<'png' | 'jpeg' | 'webp'>('png');
  const [exportFilename, setExportFilename] = useState('studio-export.png');
  const [exportMessage, setExportMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const handleApply = async () => {
    if (!props.selectedAsset) return;
    setBusy(true);
    try {
      await props.onApplyAdjustments(props.selectedAsset.id, {
        brightness,
        contrast,
        saturation,
        rotate,
        flipHorizontal,
        outputFormat,
        ...(overlayText.trim().length > 0 ? { textOverlay: { text: overlayText.trim() } } : {}),
      });
    } finally {
      setBusy(false);
    }
  };

  const handleReset = () => {
    setBrightness(1.0);
    setContrast(1.0);
    setSaturation(1.0);
    setRotate(0);
    setFlipHorizontal(false);
    setOverlayText('');
  };

  const handleExport = async () => {
    if (!props.selectedAsset || !exportFilename.trim()) return;
    setBusy(true);
    try {
      const savedPath = await props.onExportAsset(props.selectedAsset.id, exportFilename.trim());
      setExportMessage(`Exportado: ${savedPath}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="panel panel-right">
      <div className="panel-section">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 className="section-title">Ajustes Sharp (Offline)</h2>
          <button type="button" onClick={handleReset} style={{ padding: '0.2rem 0.5rem' }}>
            Resetar
          </button>
        </div>

        <label className="slider-field">
          <div className="slider-header">
            <span>Brilho</span>
            <span>{brightness.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={0.2}
            max={2.2}
            step={0.05}
            value={brightness}
            onChange={(e) => setBrightness(Number(e.target.value))}
          />
        </label>

        <label className="slider-field">
          <div className="slider-header">
            <span>Contraste</span>
            <span>{contrast.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={0.2}
            max={2.2}
            step={0.05}
            value={contrast}
            onChange={(e) => setContrast(Number(e.target.value))}
          />
        </label>

        <label className="slider-field">
          <div className="slider-header">
            <span>Saturação</span>
            <span>{saturation.toFixed(2)}</span>
          </div>
          <input
            type="range"
            min={0.0}
            max={2.5}
            step={0.05}
            value={saturation}
            onChange={(e) => setSaturation(Number(e.target.value))}
          />
        </label>

        <label className="slider-field">
          <div className="slider-header">
            <span>Rotação</span>
            <span>{rotate}°</span>
          </div>
          <select value={rotate} onChange={(e) => setRotate(Number(e.target.value))}>
            <option value={0}>0°</option>
            <option value={90}>90°</option>
            <option value={180}>180°</option>
            <option value={270}>270°</option>
          </select>
        </label>

        <label className="row meta-text">
          <input
            type="checkbox"
            checked={flipHorizontal}
            onChange={(e) => setFlipHorizontal(e.target.checked)}
          />
          Espelhar horizontalmente
        </label>

        <input
          type="text"
          placeholder="Texto SVG opcional (ex: Marca d'água)"
          value={overlayText}
          onChange={(e) => setOverlayText(e.target.value)}
        />

        <select value={outputFormat} onChange={(e) => setOutputFormat(e.target.value as 'png' | 'jpeg' | 'webp')}>
          <option value="png">Saída PNG</option>
          <option value="jpeg">Saída JPEG</option>
          <option value="webp">Saída WEBP</option>
        </select>

        <button
          type="button"
          className="btn-primary"
          disabled={!props.selectedAsset || busy}
          onClick={() => void handleApply()}
        >
          Aplicar Ajuste Sharp (Nova Versão)
        </button>
      </div>

      <div className="panel-section">
        <h2 className="section-title">Exportar Versão</h2>
        <div className="row">
          <input
            type="text"
            value={exportFilename}
            onChange={(e) => setExportFilename(e.target.value)}
            placeholder="nome-arquivo.png"
          />
          <button
            type="button"
            disabled={!props.selectedAsset || !exportFilename.trim() || busy}
            onClick={() => void handleExport()}
          >
            Exportar
          </button>
        </div>
        {exportMessage && <span className="meta-text">{exportMessage}</span>}
      </div>

      <div className="panel-section">
        <h2 className="section-title">Histórico de Versões ({props.assets.length})</h2>
        <div className="history-list">
          {props.assets.map((asset, index) => (
            <button
              key={asset.id}
              type="button"
              className={`history-item ${props.selectedAsset?.id === asset.id ? 'history-item-active' : ''}`}
              onClick={() => props.onSelectAsset(asset.id)}
            >
              <strong>
                v{index + 1} • {asset.originKind}
              </strong>
              <span className="meta-text">
                {asset.width}x{asset.height} • {asset.mime}
                {asset.parentAssetId ? ' • derivada' : ' • original'}
              </span>
            </button>
          ))}
        </div>
      </div>
    </aside>
  );
}
