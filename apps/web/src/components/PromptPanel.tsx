import { useState, type ChangeEvent } from 'react';
import type { AssetRecord, JobRecord } from '@nando/contracts';

export interface PromptPanelProps {
  readonly projectId: string;
  readonly selectedAsset: AssetRecord | null;
  readonly activeJob: JobRecord | null;
  readonly progressMessage: string | null;
  readonly onImportFile: (base64: string) => Promise<void>;
  readonly onGenerate: (prompt: string, transparentBackground: boolean) => Promise<void>;
  readonly onEditWithAi: (assetId: string, prompt: string) => Promise<void>;
  readonly onCancelJob: (jobId: string) => Promise<void>;
}

export function PromptPanel(props: PromptPanelProps) {
  const [prompt, setPrompt] = useState('');
  const [transparentBg, setTransparentBg] = useState(false);
  const [mode, setMode] = useState<'generate' | 'edit'>('generate');
  const [busy, setBusy] = useState(false);

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') resolve(reader.result);
          else reject(new Error('Falha ao ler arquivo'));
        };
        reader.onerror = () => reject(reader.error ?? new Error('Erro de leitura'));
        reader.readAsDataURL(file);
      });
      await props.onImportFile(dataUrl);
    } finally {
      setBusy(false);
      event.target.value = '';
    }
  };

  const handleSubmit = async () => {
    const trimmed = prompt.trim();
    if (trimmed.length < 3 || !props.projectId) return;
    setBusy(true);
    try {
      if (mode === 'edit' && props.selectedAsset) {
        await props.onEditWithAi(props.selectedAsset.id, trimmed);
      } else {
        await props.onGenerate(trimmed, transparentBg);
      }
    } finally {
      setBusy(false);
    }
  };

  const isRunning = props.activeJob?.status === 'queued' || props.activeJob?.status === 'running';

  return (
    <aside className="panel panel-left">
      <div className="panel-section">
        <h2 className="section-title">1. Importar Original</h2>
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          disabled={!props.projectId || busy}
          onChange={(e) => void handleFileChange(e)}
        />
        <span className="meta-text">Originais são preservados bit-a-bit (SHA-256).</span>
      </div>

      <div className="panel-section">
        <h2 className="section-title">2. Geração / Edição Codex</h2>
        <div className="row">
          <button
            type="button"
            className={mode === 'generate' ? 'btn-primary' : ''}
            onClick={() => setMode('generate')}
            style={{ flex: 1 }}
          >
            Gerar Nova
          </button>
          <button
            type="button"
            className={mode === 'edit' ? 'btn-primary' : ''}
            onClick={() => setMode('edit')}
            disabled={!props.selectedAsset}
            style={{ flex: 1 }}
          >
            Editar Selecionada
          </button>
        </div>

        <textarea
          placeholder={
            mode === 'edit'
              ? 'Descreva a edição desejada sobre a imagem selecionada...'
              : 'Descreva a imagem que deseja gerar via ChatGPT/Codex...'
          }
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        />

        {mode === 'generate' && (
          <label className="row meta-text">
            <input
              type="checkbox"
              checked={transparentBg}
              onChange={(e) => setTransparentBg(e.target.checked)}
            />
            Fundo transparente (quando suportado)
          </label>
        )}

        <div className="row">
          <button
            type="button"
            className="btn-primary"
            style={{ flex: 1 }}
            disabled={!props.projectId || prompt.trim().length < 3 || busy || isRunning}
            onClick={() => void handleSubmit()}
          >
            {mode === 'edit' ? 'Editar com IA' : 'Gerar Imagem'}
          </button>

          {isRunning && props.activeJob && (
            <button
              type="button"
              className="btn-danger"
              onClick={() => void props.onCancelJob(props.activeJob!.id)}
            >
              Cancelar
            </button>
          )}
        </div>

        {props.progressMessage && (
          <div className="status-banner" role="status">
            {props.progressMessage}
          </div>
        )}
      </div>
    </aside>
  );
}
