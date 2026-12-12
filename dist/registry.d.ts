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
export declare const PROVIDERS: Provider[];
export declare function findEntry(name: string): Provider | undefined;
