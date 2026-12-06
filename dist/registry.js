"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PROVIDERS = void 0;
exports.findEntry = findEntry;
/**
 * Canonical provider registry, inlined at build time from providers.json
 * (kept in sync from the repo root by scripts/sync-providers). Single source
 * of truth shared with the Python package.
 */
const providers_json_1 = __importDefault(require("./providers.json"));
exports.PROVIDERS = providers_json_1.default.providers;
function findEntry(name) {
    return exports.PROVIDERS.find((entry) => entry.name === name);
}
