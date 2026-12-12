"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_COOLDOWNS = exports.Cooldowns = void 0;
function slot(provider, model) {
    return JSON.stringify([provider.baseUrl, provider.apiKey ?? null, model]);
}
class Cooldowns {
    constructor(clock = Date.now) {
        this.clock = clock;
        this.readyAt = new Map();
    }
    start(provider, model, waitMs) {
        this.readyAt.set(slot(provider, model), this.clock() + waitMs);
    }
    remainingMs(provider, model) {
        const readyAt = this.readyAt.get(slot(provider, model));
        if (readyAt === undefined)
            return 0;
        const remaining = readyAt - this.clock();
        if (remaining <= 0) {
            this.readyAt.delete(slot(provider, model));
            return 0;
        }
        return remaining;
    }
    clear() {
        this.readyAt.clear();
    }
}
exports.Cooldowns = Cooldowns;
exports.DEFAULT_COOLDOWNS = new Cooldowns();
