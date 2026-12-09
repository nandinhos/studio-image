import { useEffect } from 'react';
import type { AssetRecord } from '@nando/contracts';
import { formatAssetOriginLabelPt } from '../state/nis-state.js';

export interface ComposedPromptModalProps {
  readonly prompt: string | null;
  readonly onClose: () => void;
}

export function ComposedPromptModal({ prompt, onClose }: ComposedPromptModalProps) {
  if (prompt === null) return null;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <strong>Prompt Técnico Composto</strong>
          <button type="button" onClick={onClose}>
            Fechar
          </button>
        </div>
        <pre className="prompt-pre">{prompt}</pre>
      </div>
    </div>
  );
}

export interface SavePresetModalProps {
  readonly open: boolean;
  readonly presetName: string;
  readonly onChangePresetName: (value: string) => void;
  readonly onClose: () => void;
  readonly onSave: () => Promise<void>;
}

export function SavePresetModal({
  open,
  presetName,
  onChangePresetName,
  onClose,
  onSave,
}: SavePresetModalProps) {
  if (!open) return null;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" style={{ maxWidth: '420px' }} onClick={(e) => e.stopPropagation()}>
        <strong>Salvar Preset Personalizado</strong>
        <input
          type="text"
          placeholder="Nome do preset..."
          value={presetName}
          onChange={(e) => onChangePresetName(e.target.value)}
        />
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" onClick={onClose}>
            Cancelar
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={!presetName.trim()}
            onClick={() => void onSave()}
          >
            Salvar
          </button>
        </div>
      </div>
    </div>
  );
}

export interface DeleteAssetModalProps {
  readonly pending: {
    readonly asset: AssetRecord;
    readonly versionNumber: number;
  } | null;
  readonly previewUrl: string | undefined;
  readonly deleting: boolean;
  readonly error: string | null;
  readonly onCancel: () => void;
  readonly onConfirm: () => Promise<void>;
}

export function DeleteAssetModal({
  pending,
  previewUrl,
  deleting,
  error,
  onCancel,
  onConfirm,
}: DeleteAssetModalProps) {
  useEffect(() => {
    if (!pending || deleting) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [deleting, onCancel, pending]);

  if (!pending) return null;

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!deleting) onCancel();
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
          {previewUrl && (
            <img
              className="modal-item-thumb"
              src={previewUrl}
              alt={`Prévia v${pending.versionNumber}`}
            />
          )}
          <div className="modal-item-meta">
            <strong>
              v{pending.versionNumber} • {formatAssetOriginLabelPt(pending.asset.originKind)}
            </strong>
            <span className="meta-text">
              {pending.asset.width}×{pending.asset.height} • {pending.asset.mime}
            </span>
            <span className="meta-text">
              {new Date(pending.asset.createdAt).toLocaleString('pt-BR')}
            </span>
          </div>
        </div>
        <p className="meta-text" style={{ margin: 0 }}>
          {pending.asset.originKind === 'imported'
            ? 'Esta cópia será removida permanentemente do projeto no workspace local. O arquivo original no seu computador permanece intacto e versões derivadas continuam na listagem.'
            : 'Esta edição será removida permanentemente da listagem e do workspace local. Outras versões do projeto continuam preservadas.'}
        </p>
        {error && <div className="error-banner">{error}</div>}
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" disabled={deleting} onClick={onCancel}>
            Cancelar
          </button>
          <button
            type="button"
            className="btn-danger-solid"
            disabled={deleting}
            onClick={() => void onConfirm()}
          >
            {deleting ? 'Excluindo...' : 'Excluir permanentemente'}
          </button>
        </div>
      </div>
    </div>
  );
}
