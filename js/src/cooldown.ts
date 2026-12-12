import type { ChainProvider } from "./chain";

type CooldownTarget = Pick<ChainProvider, "baseUrl" | "apiKey">;

function slot(provider: CooldownTarget, model: string): string {
  return JSON.stringify([provider.baseUrl, provider.apiKey ?? null, model]);
}

export class Cooldowns {
  private readonly readyAt = new Map<string, number>();

  constructor(private readonly clock: () => number = Date.now) {}

  start(provider: CooldownTarget, model: string, waitMs: number): void {
    this.readyAt.set(slot(provider, model), this.clock() + waitMs);
  }

  remainingMs(provider: CooldownTarget, model: string): number {
    const readyAt = this.readyAt.get(slot(provider, model));
    if (readyAt === undefined) return 0;
    const remaining = readyAt - this.clock();
    if (remaining <= 0) {
      this.readyAt.delete(slot(provider, model));
      return 0;
    }
    return remaining;
  }

  clear(): void {
    this.readyAt.clear();
  }
}

export const DEFAULT_COOLDOWNS = new Cooldowns();
