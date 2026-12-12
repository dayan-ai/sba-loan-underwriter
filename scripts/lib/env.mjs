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

// Values copied from an example file instead of being set (SBA-L9).
const PLACEHOLDER = /^(?:replace[_-]?me|change[_-]?me|changeit|todo|xxx+|secret|password|<[^>]*>|your[_-].*)$/i;

/**
 * Required secret: environment variable or <repo>/.env only. Never echoed in
 * errors. Placeholder values such as REPLACE_ME are refused, and so is a value
 * shorter than `minLength` (use 32+ for HMAC keys).
 * @param {string} name
 * @param {{ minLength?: number }} [options]
 */
export function secret(name, { minLength = 1 } = {}) {
  const v = optional(name);
  if (!v) throw new Error(`Missing secret ${name}. Set it in the environment or in .env (see .env.example).`);
  if (PLACEHOLDER.test(v) || /REPLACE_ME/i.test(v)) {
    throw new Error(`Secret ${name} still holds a placeholder value. Set a real value (see .env.example).`);
  }
  if (v.length < minLength) {
    throw new Error(`Secret ${name} is too short (${v.length} characters; at least ${minLength} required). Generate one with: openssl rand -hex 32`);
  }
  return v;
}
