import { useState } from 'react';
import type { AssetRecord } from '@nando/contracts';

export interface CanvasStageProps {
  readonly selectedAsset: AssetRecord | null;
  readonly selectedUrl: string | null;
  readonly parentAsset: AssetRecord | null;
  readonly parentUrl: string | null;
}

export function CanvasStage(props: CanvasStageProps) {
  const [zoom, setZoom] = useState<'fit' | '100' | '150'>('fit');
  const [compareEnabled, setCompareEnabled] = useState(false);
  const [splitPercent, setSplitPercent] = useState(50);

  const canCompare = Boolean(props.parentAsset && props.parentUrl && props.selectedUrl);

  const imgStyle =
    zoom === 'fit'
      ? { maxWidth: '100%', maxHeight: '68vh' }
      : zoom === '100'
        ? { width: `${props.selectedAsset?.width ?? 512}px`, maxWidth: 'none', maxHeight: 'none' }
        : { width: `${Math.round((props.selectedAsset?.width ?? 512) * 1.5)}px`, maxWidth: 'none', maxHeight: 'none' };

  return (
    <section className="canvas-stage">
      <div className="canvas-toolbar">
        <div className="row">
          <button type="button" className={zoom === 'fit' ? 'btn-primary' : ''} onClick={() => setZoom('fit')}>
            Ajustar
          </button>
          <button type="button" className={zoom === '100' ? 'btn-primary' : ''} onClick={() => setZoom('100')}>
            100%
          </button>
          <button type="button" className={zoom === '150' ? 'btn-primary' : ''} onClick={() => setZoom('150')}>
            150%
          </button>
        </div>

        {canCompare && (
          <div className="row">
            <label className="row meta-text">
              <input
                type="checkbox"
                checked={compareEnabled}
                onChange={(e) => setCompareEnabled(e.target.checked)}
              />
              Comparar Antes vs Depois
            </label>
            {compareEnabled && (
              <input
                type="range"
                min={0}
                max={100}
                value={splitPercent}
                onChange={(e) => setSplitPercent(Number(e.target.value))}
                style={{ width: '120px' }}
              />
            )}
          </div>
        )}

        <div className="meta-text">
          {props.selectedAsset
            ? `${props.selectedAsset.width}x${props.selectedAsset.height} • ${props.selectedAsset.mime} • sha256:${props.selectedAsset.sha256.slice(0, 10)}…`
            : 'Nenhum asset selecionado'}
        </div>
      </div>

      <div className="canvas-viewport">
        {!props.selectedAsset || !props.selectedUrl ? (
          <div className="canvas-empty">
            <p>Importe uma imagem original ou gere uma nova imagem via Codex para começar.</p>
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

      {props.selectedAsset?.revisedPrompt && (
        <div className="canvas-toolbar">
          <span className="meta-text">Prompt revisado: {props.selectedAsset.revisedPrompt}</span>
        </div>
      )}
    </section>
  );
}
