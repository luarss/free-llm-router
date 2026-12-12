import type { ChainProvider } from "./chain";
type CooldownTarget = Pick<ChainProvider, "baseUrl" | "apiKey">;
export declare class Cooldowns {
    private readonly clock;
    private readonly readyAt;
    constructor(clock?: () => number);
    start(provider: CooldownTarget, model: string, waitMs: number): void;
    remainingMs(provider: CooldownTarget, model: string): number;
    clear(): void;
}
export declare const DEFAULT_COOLDOWNS: Cooldowns;
export {};
