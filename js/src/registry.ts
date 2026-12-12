/**
 * Canonical provider registry, inlined at build time from providers.json
 * (copied from the repo root by the prebuild script). Single source of truth
 * shared with the Python package.
 */
import registry from "./providers.json";

export interface Provider {
  name: string;
  base_url: string;
  key_env?: string;
  models: string[];
  vision_models?: string[];
  key_env_aliases?: string[];
  base_url_env?: string;
  keyless?: boolean;
  key_fingerprint_field?: string;
  opt_in?: boolean;
  paid?: boolean;
}

export const PROVIDERS: Provider[] = registry.providers as Provider[];

export function findEntry(name: string): Provider | undefined {
  return PROVIDERS.find((entry) => entry.name === name);
}
