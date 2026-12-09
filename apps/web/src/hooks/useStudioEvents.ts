import { useEffect, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { AccountStatus, AssetRecord, JobRecord } from '@nando/contracts';
import type { ProviderSummaryDto, WebHttpTransport } from '../transport/web-http-transport.js';

export interface UseStudioEventsOptions {
  readonly hasToken: boolean;
  readonly transport: WebHttpTransport;
  readonly activeProviderId: string;
  readonly selectAsset: (assetId: string) => void;
  readonly setAccount: Dispatch<SetStateAction<AccountStatus | null>>;
  readonly setProviders: Dispatch<SetStateAction<readonly ProviderSummaryDto[]>>;
  readonly setAssets: Dispatch<SetStateAction<readonly AssetRecord[]>>;
  readonly setActiveJob: Dispatch<SetStateAction<JobRecord | null>>;
  readonly setStatusText: Dispatch<SetStateAction<string>>;
  readonly setProgressMessage: Dispatch<SetStateAction<string | null>>;
  readonly setErrorBanner: Dispatch<SetStateAction<string | null>>;
}

export function useStudioEvents({
  hasToken,
  transport,
  activeProviderId,
  selectAsset,
  setAccount,
  setProviders,
  setAssets,
  setActiveJob,
  setStatusText,
  setProgressMessage,
  setErrorBanner,
}: UseStudioEventsOptions): boolean {
  const [sseConnected, setSseConnected] = useState(false);

  useEffect(() => {
    if (!hasToken) return;
    setSseConnected(true);
    const unsub = transport.subscribeEvents((event) => {
      if (event.type === 'account.rateLimits.updated') {
        setAccount((prev) => (prev ? { ...prev, rateLimits: event.rateLimits } : prev));
        return;
      }
      if (event.type === 'provider.auth.updated') {
        setProviders((prev) =>
          prev.map((p) =>
            p.id === event.providerId
              ? { ...p, installed: event.installed, account: event.account }
              : p,
          ),
        );
        setAccount((prev) => {
          if (activeProviderId === event.providerId || activeProviderId === 'auto') {
            return event.account;
          }
          return prev;
        });
        return;
      }
      if (event.type === 'job.started') {
        setStatusText('Renderizando...');
        setProgressMessage('Turno iniciado no motor de imagem...');
        return;
      }
      if (event.type === 'job.progress') {
        setStatusText('Renderizando...');
        setProgressMessage(`${event.phase}: ${event.message}`);
        return;
      }
      if (event.type === 'job.completed') {
        setStatusText('Pronto');
        setProgressMessage(null);
        setActiveJob((prev) => (prev && prev.id === event.jobId ? { ...prev, status: 'completed' } : prev));
        setAssets((prev) => (prev.some((a) => a.id === event.asset.id) ? prev : [...prev, event.asset]));
        selectAsset(event.asset.id);
        return;
      }
      if (event.type === 'job.cancelled') {
        setStatusText('Pronto');
        setProgressMessage('Renderização cancelada.');
        setActiveJob((prev) => (prev && prev.id === event.jobId ? { ...prev, status: 'cancelled' } : prev));
        return;
      }
      if (event.type === 'job.failed') {
        setStatusText('Pronto');
        setProgressMessage(null);
        setErrorBanner(`${event.errorCode}: ${event.message}`);
        setActiveJob((prev) => (prev && prev.id === event.jobId ? { ...prev, status: 'failed' } : prev));
      }
    });

    return () => {
      unsub();
      setSseConnected(false);
    };
  }, [
    activeProviderId,
    hasToken,
    selectAsset,
    setAccount,
    setActiveJob,
    setAssets,
    setErrorBanner,
    setProgressMessage,
    setProviders,
    setStatusText,
    transport,
  ]);

  return sseConnected;
}
