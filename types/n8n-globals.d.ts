// Values injected into the n8n Code nodes (and by scripts/lib/load-core.mjs)
// before n8n/lib/*.js runs. Used only by `npm run typecheck`.
declare const LOAN_SCHEMA: Record<string, any>;
declare const UNDERWRITER_SYSTEM_PROMPT: string;
declare const UNDERWRITING_CONFIG: Record<string, any> | null;
