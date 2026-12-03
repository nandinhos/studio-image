import type { StudioSseEvent } from '@nando/contracts';

/**
 * Barramento simples de eventos SSE em memória para publicação em tempo real.
 */
export class SseEventBus {
  private readonly listeners = new Set<(event: StudioSseEvent) => void>();

  get subscriberCount(): number {
    return this.listeners.size;
  }

  subscribe(listener: (event: StudioSseEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(event: StudioSseEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}
