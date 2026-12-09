import {
  StudioError,
  type AccountStatus,
  type IImageProviderAdapter,
  type ProviderCapabilities,
  type ProviderModelInfo,
} from '@nando/contracts';

export interface RegisteredProviderEntry {
  readonly id: string;
  readonly displayName: string;
  readonly adapter: IImageProviderAdapter;
}

export interface ProviderSummary {
  readonly id: string;
  readonly displayName: string;
  readonly installed: boolean;
  readonly capabilities: ProviderCapabilities;
  readonly account: AccountStatus;
  readonly models: readonly ProviderModelInfo[];
}

/**
 * Registro desacoplado de provedores de imagem com seleção automática ou explícita.
 */
export class ProviderRegistry {
  private readonly entries = new Map<string, RegisteredProviderEntry>();

  register(entry: RegisteredProviderEntry): void {
    this.entries.set(entry.id, entry);
  }

  get(id: string): RegisteredProviderEntry | undefined {
    return this.entries.get(id);
  }

  listEntries(): readonly RegisteredProviderEntry[] {
    return Array.from(this.entries.values());
  }

  async resolve(requestedId?: string): Promise<IImageProviderAdapter> {
    const entries = this.listEntries();
    if (entries.length === 0) {
      throw new StudioError('PROVIDER_FAILURE', 'No image providers registered.');
    }

    if (requestedId && requestedId !== 'auto') {
      const explicit = this.entries.get(requestedId);
      if (!explicit) {
        throw new StudioError('STORAGE_NOT_FOUND', `Provider not found: ${requestedId}`, {
          providerId: requestedId,
        });
      }
      return explicit.adapter;
    }

    // Modo Automático: prioriza provedor autenticado (preferindo codex-app-server se disponível)
    const prioritized = [...entries].sort((a, b) => {
      if (a.id === 'codex-app-server') return -1;
      if (b.id === 'codex-app-server') return 1;
      return 0;
    });

    for (const entry of prioritized) {
      try {
        const status = await entry.adapter.getAccountStatus();
        if (status.authenticated) {
          return entry.adapter;
        }
      } catch {
        // continua tentando próximo provedor
      }
    }

    return prioritized[0]!.adapter;
  }

  async listSummaries(): Promise<readonly ProviderSummary[]> {
    const summaries: ProviderSummary[] = [];
    for (const entry of this.entries.values()) {
      const installed = entry.adapter.isInstalled ? await entry.adapter.isInstalled() : true;
      if (!installed) {
        summaries.push({
          id: entry.id,
          displayName: entry.displayName,
          installed: false,
          capabilities: {
            providerId: entry.id,
            imageGeneration: false,
            imageEditing: false,
            streamingProgress: false,
            supportsCancel: false,
          },
          account: {
            authenticated: false,
            authMode: 'unauthenticated',
            planType: null,
            rateLimits: null,
          },
          models: [],
        });
        continue;
      }

      const [capabilities, account, models] = await Promise.all([
        entry.adapter.getCapabilities(),
        entry.adapter.getAccountStatus(),
        entry.adapter.listModels(),
      ]);
      summaries.push({
        id: entry.id,
        displayName: entry.displayName,
        installed: true,
        capabilities,
        account,
        models,
      });
    }
    return summaries;
  }
}
