import { useState } from 'react';
import type { ProviderSummaryDto } from '../transport/web-http-transport.js';

const CODEX_INSTALL_URL = 'https://github.com/openai/codex';
const GEMINI_API_KEY_URL = 'https://aistudio.google.com/apikey';

export interface AccountsModalProps {
  readonly open: boolean;
  readonly isOnboarding: boolean;
  readonly inTauri: boolean;
  readonly providers: readonly ProviderSummaryDto[];
  readonly onClose: () => void;
  readonly onContinueOffline: () => Promise<void>;
  readonly onOpenExternalUrl: (url: string) => Promise<void>;
  readonly onConnectCodex: () => Promise<void>;
  readonly onDisconnectCodex: () => Promise<void>;
  readonly onConnectGemini: (apiKey: string) => Promise<void>;
  readonly onDisconnectGemini: () => Promise<void>;
}

export function AccountsModal(props: AccountsModalProps) {
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [busyProvider, setBusyProvider] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  if (!props.open) return null;

  const codexProvider = props.providers.find((p) => p.id === 'codex-app-server') ?? null;
  const geminiProvider = props.providers.find((p) => p.id === 'google-gemini') ?? null;

  const codexInstalled = codexProvider?.installed ?? false;
  const codexAuthenticated = codexProvider?.account.authenticated ?? false;
  const geminiAuthenticated = geminiProvider?.account.authenticated ?? false;

  const runAction = async (key: string, fn: () => Promise<void>, successMsg?: string) => {
    setBusyProvider(key);
    setActionError(null);
    setActionNotice(null);
    try {
      await fn();
      if (successMsg) setActionNotice(successMsg);
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Falha ao atualizar conta do provedor.');
    } finally {
      setBusyProvider(null);
    }
  };

  const renderExternalLink = (url: string, label: string) => {
    if (props.inTauri) {
      return (
        <button
          type="button"
          onClick={() => void props.onOpenExternalUrl(url)}
          style={{ padding: '4px 8px', fontSize: '0.76rem' }}
        >
          {label}
        </button>
      );
    }
    return (
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        style={{ color: 'var(--accent, #60a5fa)', fontSize: '0.78rem', textDecoration: 'underline' }}
      >
        {label}
      </a>
    );
  };

  return (
    <div
      className="modal-backdrop"
      onClick={() => {
        if (!busyProvider) props.onClose();
      }}
    >
      <div
        className="modal-card"
        style={{ maxWidth: '560px', width: '92vw', display: 'flex', flexDirection: 'column', gap: '14px' }}
        role="dialog"
        aria-modal="true"
        aria-labelledby="accounts-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <strong id="accounts-modal-title" style={{ fontSize: '1.02rem' }}>
              {props.isOnboarding ? 'Bem-vindo ao Nando Image Studio' : 'Contas e Provedores de IA'}
            </strong>
            <p className="meta-text" style={{ margin: '4px 0 0 0' }}>
              {props.isOnboarding
                ? 'Conecte pelo menos um motor de geração de imagens ou continue no modo offline (Sharp).'
                : 'Gerencie suas conexões locais de provedores generativos.'}
            </p>
          </div>
          <button type="button" disabled={Boolean(busyProvider)} onClick={props.onClose}>
            Fechar
          </button>
        </div>

        {actionError && <div className="error-banner">{actionError}</div>}
        {actionNotice && <div className="notice-subtle">{actionNotice}</div>}

        {/* Cartão ChatGPT (Codex OAuth) */}
        <section
          style={{
            border: '1px solid var(--border)',
            borderRadius: '8px',
            padding: '12px',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
          }}
        >
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <strong>ChatGPT (Codex OAuth)</strong>
              <span className="meta-text" style={{ marginLeft: '8px' }}>
                {codexAuthenticated ? 'Conectado ✓' : 'Desconectado'}
              </span>
            </div>
            {codexProvider?.account.planType && codexAuthenticated && (
              <span className="meta-text">Plano: {codexProvider.account.planType}</span>
            )}
          </div>

          {!codexInstalled ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              <p className="meta-text" style={{ margin: 0 }}>
                A CLI do Codex não foi detectada neste computador. Instale o Codex CLI para conectar sua conta ChatGPT
                via OAuth em 1 clique.
              </p>
              <div>{renderExternalLink(CODEX_INSTALL_URL, 'Instalar Codex CLI (github.com/openai/codex)')}</div>
            </div>
          ) : (
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="meta-text">
                {codexAuthenticated
                  ? 'Sessão OAuth ativa no Codex local.'
                  : 'Autenticação oficial via navegador (sem chave manual).'}
              </span>
              {codexAuthenticated ? (
                <button
                  type="button"
                  className="btn-danger"
                  disabled={Boolean(busyProvider)}
                  onClick={() =>
                    void runAction(
                      'codex',
                      () => props.onDisconnectCodex(),
                      'Conta ChatGPT desconectada.',
                    )
                  }
                >
                  {busyProvider === 'codex' ? 'Desconectando...' : 'Desconectar'}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-primary"
                  disabled={Boolean(busyProvider)}
                  onClick={() =>
                    void runAction(
                      'codex',
                      () => props.onConnectCodex(),
                      'Conexão ChatGPT iniciada.',
                    )
                  }
                >
                  {busyProvider === 'codex' ? 'Conectando...' : 'Conectar com ChatGPT'}
                </button>
              )}
            </div>
          )}
        </section>

        {/* Cartão Google Gemini / Imagen */}
        <section
          style={{
            border: '1px solid var(--border)',
            borderRadius: '8px',
            padding: '12px',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
          }}
        >
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <strong>Google Gemini / Imagen</strong>
              <span className="meta-text" style={{ marginLeft: '8px' }}>
                {geminiAuthenticated ? 'Conectado ✓' : 'Desconectado'}
              </span>
            </div>
            {renderExternalLink(GEMINI_API_KEY_URL, 'Obter API Key no AI Studio')}
          </div>

          <p className="meta-text" style={{ margin: 0 }}>
            {props.inTauri
              ? 'Sua API Key é armazenada exclusivamente no cofre seguro do sistema operacional (Keyring).'
              : 'No modo Web, a API Key é mantida apenas em memória na sessão temporária atual e nunca é salva no navegador.'}
          </p>

          <div className="row" style={{ gap: '8px' }}>
            <input
              type="password"
              autoComplete="off"
              placeholder="Cole sua Google AI Studio API Key..."
              value={geminiApiKey}
              disabled={Boolean(busyProvider)}
              onChange={(e) => setGeminiApiKey(e.target.value)}
              style={{ flex: 1 }}
            />
            <button
              type="button"
              className="btn-primary"
              disabled={!geminiApiKey.trim() || Boolean(busyProvider)}
              onClick={() => {
                const keyToSubmit = geminiApiKey.trim();
                if (!keyToSubmit) return;
                void runAction(
                  'gemini-connect',
                  async () => {
                    await props.onConnectGemini(keyToSubmit);
                    setGeminiApiKey('');
                  },
                  'Google Gemini conectado com sucesso.',
                );
              }}
            >
              {busyProvider === 'gemini-connect' ? 'Conectando...' : 'Salvar e Conectar'}
            </button>
          </div>

          {geminiAuthenticated && (
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn-danger"
                disabled={Boolean(busyProvider)}
                onClick={() =>
                  void runAction(
                    'gemini-disconnect',
                    async () => {
                      await props.onDisconnectGemini();
                      setGeminiApiKey('');
                    },
                    'Credencial do Google Gemini removida.',
                  )
                }
              >
                {busyProvider === 'gemini-disconnect' ? 'Removendo...' : 'Remover Credencial'}
              </button>
            </div>
          )}
        </section>

        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginTop: '4px' }}>
          <button
            type="button"
            disabled={Boolean(busyProvider)}
            onClick={() =>
              void runAction('offline', async () => {
                await props.onContinueOffline();
              })
            }
          >
            Continuar Offline (apenas Sharp)
          </button>
          <button type="button" disabled={Boolean(busyProvider)} onClick={props.onClose}>
            Concluir
          </button>
        </div>
      </div>
    </div>
  );
}
