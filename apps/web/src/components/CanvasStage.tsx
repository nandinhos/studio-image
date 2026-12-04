import { useState, type DragEvent } from 'react';
import type { AssetRecord } from '@nando/contracts';
import { readFileAsDataUrl } from './StudioSidebar.js';

export interface CanvasStageProps {
  readonly projectName: string;
  readonly mode: 'generate' | 'edit';
  readonly onChangeMode: (mode: 'generate' | 'edit') => void;
  readonly selectedAsset: AssetRecord | null;
  readonly selectedUrl: string | null;
  readonly parentAsset: AssetRecord | null;
  readonly parentUrl: string | null;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onImportBase64: (base64: string) => Promise<void>;
}

export function CanvasStage(props: CanvasStageProps) {
  const [zoomPercent, setZoomPercent] = useState<number>(100);
  const [fitMode, setFitMode] = useState<boolean>(true);
  const [compareEnabled, setCompareEnabled] = useState<boolean>(false);
  const [splitPercent, setSplitPercent] = useState<number>(50);
  const [dragging, setDragging] = useState<boolean>(false);

  const canCompare = Boolean(props.parentAsset && props.parentUrl && props.selectedUrl);

  const imgStyle = fitMode
    ? { maxWidth: '100%', maxHeight: '68vh' }
    : {
        width: `${Math.round(((props.selectedAsset?.width ?? 512) * zoomPercent) / 100)}px`,
        maxWidth: 'none',
        maxHeight: 'none',
      };

  const handleDrop = async (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    const dataUrl = await readFileAsDataUrl(file);
    await props.onImportBase64(dataUrl);
  };

  return (
    <section
      className="nis-stage"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => void handleDrop(e)}
    >
      <header className="stage-header">
        <div className="row">
          <strong>{props.projectName || 'Sem projeto'}</strong>
          {props.selectedAsset && (
            <span className="meta-text">
              • {props.selectedAsset.width}×{props.selectedAsset.height} • {props.selectedAsset.mime} • sha256:
              {props.selectedAsset.sha256.slice(0, 8)}
            </span>
          )}
        </div>

        <div className="row">
          <button
            type="button"
            className={props.mode === 'edit' ? 'btn-primary' : ''}
            disabled={!props.selectedAsset}
            onClick={() => props.onChangeMode('edit')}
          >
            Editar Selecionada
          </button>
          <button
            type="button"
            className={props.mode === 'generate' ? 'btn-primary' : ''}
            onClick={() => props.onChangeMode('generate')}
          >
            Gerar Nova
          </button>
        </div>
      </header>

      <div className="stage-viewport">
        {!props.selectedAsset || !props.selectedUrl ? (
          <div className={`dropzone ${dragging ? 'dragover' : ''}`} style={{ maxWidth: '400px' }}>
            <strong>Nenhuma imagem selecionada</strong>
            <p className="meta-text" style={{ margin: '6px 0 0 0' }}>
              Arraste uma imagem aqui, use a aba <strong>Upload</strong> ou selecione <strong>Gerar Nova</strong>.
            </p>
          </div>
        ) : (
          <div className="compare-frame">
            <img src={props.selectedUrl} alt={props.selectedAsset.originKind} style={imgStyle} />
            {compareEnabled && props.parentUrl && (
              <div
                className="compare-before-overlay"
                style={{ clipPath: `inset(0 ${100 - splitPercent}% 0 0)` }}
              >
                <img src={props.parentUrl} alt="Versão anterior" style={imgStyle} />
              </div>
            )}
          </div>
        )}
      </div>

      <footer className="stage-footer-controls">
        <div className="row">
          <button type="button" disabled={!props.canUndo} onClick={props.onUndo}>
            Undo
          </button>
          <button type="button" disabled={!props.canRedo} onClick={props.onRedo}>
            Redo
          </button>
          <button
            type="button"
            onClick={() => {
              setFitMode(false);
              setZoomPercent((z) => Math.max(25, z - 25));
            }}
          >
            Zoom -
          </button>
          <button
            type="button"
            className={!fitMode && zoomPercent === 100 ? 'btn-primary' : ''}
            onClick={() => {
              setFitMode(false);
              setZoomPercent(100);
            }}
          >
            100%
          </button>
          <button
            type="button"
            onClick={() => {
              setFitMode(false);
              setZoomPercent((z) => Math.min(250, z + 25));
            }}
          >
            Zoom +
          </button>
          <button type="button" className={fitMode ? 'btn-primary' : ''} onClick={() => setFitMode(true)}>
            Ajustar
          </button>
        </div>

        <div className="row">
          <label className="row meta-text">
            <input
              type="checkbox"
              disabled={!canCompare}
              checked={compareEnabled && canCompare}
              onChange={(e) => setCompareEnabled(e.target.checked)}
            />
            Comparação Antes/Depois
          </label>
          {compareEnabled && canCompare && (
            <input
              type="range"
              min={0}
              max={100}
              value={splitPercent}
              onChange={(e) => setSplitPercent(Number(e.target.value))}
              style={{ width: '110px' }}
            />
          )}
        </div>
      </footer>
    </section>
  );
}
