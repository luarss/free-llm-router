export declare const RATE_LIMIT_BASE_WAIT_MS = 15000;
export declare const RATE_LIMIT_MAX_WAIT_MS = 65000;
interface HttpErrorShape {
    status?: unknown;
    headers?: {
        get?: (name: string) => string | null | undefined;
    };
}
export declare function hintedWaitMs(err: HttpErrorShape, now: number): number | null;
export declare function rateLimitHintMs(err: unknown, now?: number): number | null;
export declare function rateLimitWaitMs(err: unknown, rateLimitAttempt: number, now?: number, capMs?: number): number | null;
export {};
