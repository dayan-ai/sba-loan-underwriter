/*
 * Local demo WITHOUT Docker: the in-memory mock (stand-in for Supabase Auth /
 * Storage / REST and the n8n webhook) plus the real API server, wired together
 * with fixed, public, demo-only values.
 *
 *   node scripts/dev-demo.mjs                 # mock on :8788, API on :8787
 *   cd frontend/web && npm run dev            # UI on http://localhost:3000
 *
 * Sign in as alice@banka.test / demo-password (a second, isolated tenant:
 * bob@bankb.test). Upload any PDF; the mock "pipeline" returns the SYNTHETIC
 * cypress-ridge draft so the review panel has real content. Nothing is
 * persisted and no third party is called.
 *
 * Every setting the API reads is overridden here, so a real .env in this
 * repository can never point the demo at real infrastructure.
 */

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { createMock, DEMO, MOCK_ANON_KEY, MOCK_WEBHOOK_SECRET } from './mock-backend.mjs';

const MOCK_PORT = 8788;
const API_PORT = 8787;
// The UI's origin (state-changing API calls must come from it). Override when
// port 3000 is taken:  node scripts/dev-demo.mjs --origin=http://localhost:3100
const originArg = process.argv.find((a) => a.startsWith('--origin='));
const ORIGIN = (originArg && originArg.slice('--origin='.length)) || process.env.DEMO_ORIGIN || 'http://localhost:3000';

const mock = createMock();
const { base } = await mock.listen(MOCK_PORT, '127.0.0.1');

const api = spawn(process.execPath, [fileURLToPath(new URL('../frontend/server/server.mjs', import.meta.url))], {
  stdio: 'inherit',
  env: {
    ...process.env,
    SUPABASE_URL: base,
    SUPABASE_PUBLIC_URL: base,
    SUPABASE_ANON_KEY: MOCK_ANON_KEY,
    N8N_WEBHOOK_URL: base + '/webhook/loan-job',
    N8N_WEBHOOK_SECRET: MOCK_WEBHOOK_SECRET,
    UPLOAD_TICKET_SECRET: 'demo-only-upload-ticket-secret-not-for-production',
    ALLOWED_ORIGIN: ORIGIN,
    PORT: String(API_PORT),
  },
});

console.log(`mock backend on ${base}`);
console.log(`demo sign-in at ${ORIGIN}: ${DEMO.alice.email} / ${DEMO.alice.password} (synthetic demo tenant)`);

const stop = async () => {
  api.kill();
  await mock.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
api.on('exit', (code) => {
  mock.close().finally(() => process.exit(code ?? 0));
});
