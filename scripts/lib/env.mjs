/*
 * Shared configuration loader for every script in this repository.
 *
 * Nothing sensitive or instance-specific is hardcoded anywhere in the code:
 * API keys, hostnames, credential ids and Google file ids all come from here.
 * See .env.example for the complete list of settings.
 *
 * Resolution order for a setting:
 *     real environment variable  >  <repo>/.env
 *
 * <repo>/.env is loaded automatically if it exists; variables already present
 * in the real environment are never overridden by it. Secrets are read from
 * these two places only -- never from ad-hoc key files next to the code.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const WORKING_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

const envFile = path.join(WORKING_DIR, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const clean = (v) => (typeof v === 'string' ? v.trim() : v);

/** Optional setting: env var, else `fallback` (undefined if none). */
export function optional(name, fallback) {
  const v = clean(process.env[name]);
  return v ? v : fallback;
}

/** Required non-secret setting (hostname, id, ...). Throws a pointed error if unset. */
export function need(name) {
  const v = optional(name);
  if (!v) throw new Error(`Missing required setting ${name}. Copy .env.example to .env and fill it in.`);
  return v;
}

/** Required secret: environment variable or <repo>/.env only. Never echoed in errors. */
export function secret(name) {
  const v = optional(name);
  if (v) return v;
  throw new Error(`Missing secret ${name}. Set it in the environment or in .env (see .env.example).`);
}
