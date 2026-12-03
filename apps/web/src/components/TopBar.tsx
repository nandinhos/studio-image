import { useState } from 'react';
import type { AccountStatus, ProjectRecord, ProviderModelInfo } from '@nando/contracts';

export interface TopBarProps {
  readonly account: AccountStatus | null;
  readonly models: readonly ProviderModelInfo[];
  readonly selectedModel: string;
  readonly onSelectModel: (modelId: string) => void;
  readonly projects: readonly ProjectRecord[];
  readonly selectedProjectId: string;
  readonly onSelectProject: (projectId: string) => void;
  readonly onCreateProject: (name: string) => Promise<void>;
  readonly sseConnected: boolean;
}

export function TopBar(props: TopBarProps) {
  const [newProjectName, setNewProjectName] = useState('');
  const [creating, setCreating] = useState(false);

  const primaryUsed = props.account?.rateLimits?.primary?.usedPercent ?? null;
  const secondaryUsed = props.account?.rateLimits?.secondary?.usedPercent ?? null;

  const handleCreate = async () => {
    const trimmed = newProjectName.trim();
    if (!trimmed) return;
    setCreating(true);
    try {
      await props.onCreateProject(trimmed);
      setNewProjectName('');
    } finally {
      setCreating(false);
    }
  };

  return (
    <header className="topbar">
      <div className="topbar-group">
        <span className="brand-title">Nando Image Studio</span>
        <span className={`badge ${props.account?.authenticated ? 'badge-ok' : 'badge-warn'}`}>
          {props.account?.authenticated
            ? `ChatGPT (${props.account.planType ?? props.account.authMode})`
            : 'Não autenticado'}
        </span>
        <span className={`badge ${props.sseConnected ? 'badge-ok' : 'badge-warn'}`}>
          {props.sseConnected ? 'SSE Ativo' : 'SSE Desconectado'}
        </span>
      </div>

      <div className="topbar-group">
        {primaryUsed !== null && (
          <div className="quota-meter" title="Uso na janela de 5h">
            <span>5h: {primaryUsed}%</span>
            <div className="quota-bar">
              <div className="quota-fill" style={{ width: `${Math.min(100, primaryUsed)}%` }} />
            </div>
          </div>
        )}
        {secondaryUsed !== null && (
          <div className="quota-meter" title="Uso semanal">
            <span>7d: {secondaryUsed}%</span>
            <div className="quota-bar">
              <div className="quota-fill" style={{ width: `${Math.min(100, secondaryUsed)}%` }} />
            </div>
          </div>
        )}

        <select
          aria-label="Modelo IA"
          value={props.selectedModel}
          onChange={(e) => props.onSelectModel(e.target.value)}
          style={{ width: '165px' }}
        >
          <option value="">Modelo padrão</option>
          {props.models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.displayName}
            </option>
          ))}
        </select>

        <select
          aria-label="Projeto ativo"
          value={props.selectedProjectId}
          onChange={(e) => props.onSelectProject(e.target.value)}
          style={{ width: '185px' }}
        >
          {props.projects.length === 0 && <option value="">Sem projetos</option>}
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
            style={{ width: '140px' }}
          />
          <button type="button" onClick={() => void handleCreate()} disabled={creating || !newProjectName.trim()}>
            Criar
          </button>
        </div>
      </div>
    </header>
  );
}
