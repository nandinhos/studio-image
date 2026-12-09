import type { AccountStatus } from '@nando/contracts';
import type { ProviderSummaryDto } from '../transport/web-http-transport.js';

export interface StatusBarProps {
  readonly providers: readonly ProviderSummaryDto[];
  readonly activeProviderId: string;
  readonly onChangeProvider: (providerId: string) => Promise<void>;
  readonly onOpenAccounts: () => void;
  readonly account: AccountStatus | null;
  readonly statusText: string;
  readonly sseConnected: boolean;
}

export function StatusBar(props: StatusBarProps) {
  const activeLabel =
    props.activeProviderId === 'auto'
      ? 'Automático'
      : props.providers.find((p) => p.id === props.activeProviderId)?.displayName ?? props.activeProviderId;

  const connectedCount = props.providers.filter((p) => p.account.authenticated).length;
  const primaryUsed = props.account?.rateLimits?.primary?.usedPercent;

  return (
    <footer className="nis-statusbar">
      <div className="row">
        <span>Motor de imagem · {activeLabel}</span>
        <select
          aria-label="Motor de imagem"
          value={props.activeProviderId}
          onChange={(e) => void props.onChangeProvider(e.target.value)}
          style={{ width: 'auto', padding: '2px 6px', fontSize: '0.71rem' }}
        >
          <option value="auto">Automático</option>
          {props.providers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.displayName} {p.account.authenticated ? '✓' : '(Desconectado)'}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={props.onOpenAccounts}
          style={{ padding: '2px 8px', fontSize: '0.71rem' }}
        >
          Contas ({connectedCount})
        </button>
        {primaryUsed !== undefined && <span>• Cota 5h: {primaryUsed}%</span>}
      </div>

      <div className="row">
        <span>{props.sseConnected ? 'SSE Ativo' : 'SSE Offline'}</span>
        <span>•</span>
        <strong>{props.statusText}</strong>
      </div>
    </footer>
  );
}
