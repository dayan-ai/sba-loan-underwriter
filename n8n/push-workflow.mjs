/*
 * Pushes the locally-generated n8n/sba-extraction.workflow.json to the
 * live production n8n instance via its REST API (deactivate -> PUT -> re-
 * activate, the same pattern already established for every prior push this
 * project has made). Run `node n8n/build-workflow.mjs` first to regenerate
 * the workflow file from the current schema/extraction-core.js/drafting-
 * core.js/config before running this.
 *
 * Run: node n8n/push-workflow.mjs
 */
import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { need, secret } from '../scripts/lib/env.mjs';

const here = dirname(fileURLToPath(import.meta.url));

const N8N_URL = need('N8N_BASE_URL').replace(/\/+$/, '');
const WORKFLOW_ID = need('N8N_WORKFLOW_ID');

const N8N_KEY = secret('N8N_API_KEY');
const workflow = JSON.parse(fs.readFileSync(join(here, 'sba-extraction.workflow.json'), 'utf8'));

async function main() {
  console.log('Deactivating', WORKFLOW_ID, '...');
  const deactivateResp = await fetch(`${N8N_URL}/api/v1/workflows/${WORKFLOW_ID}/deactivate`, {
    method: 'POST',
    headers: { 'X-N8N-API-KEY': N8N_KEY },
  });
  if (!deactivateResp.ok) {
    console.error('Deactivate failed:', deactivateResp.status, await deactivateResp.text());
    process.exit(1);
  }

  console.log('Pushing updated workflow...');
  const updateResp = await fetch(`${N8N_URL}/api/v1/workflows/${WORKFLOW_ID}`, {
    method: 'PUT',
    headers: { 'X-N8N-API-KEY': N8N_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(workflow),
  });
  const updated = await updateResp.json();
  if (!updateResp.ok) {
    console.error('PUT failed:', JSON.stringify(updated, null, 2));
    process.exit(1);
  }
  console.log('Pushed. Node count:', updated.nodes?.length);

  console.log('Reactivating...');
  const activateResp = await fetch(`${N8N_URL}/api/v1/workflows/${WORKFLOW_ID}/activate`, {
    method: 'POST',
    headers: { 'X-N8N-API-KEY': N8N_KEY },
  });
  if (!activateResp.ok) {
    console.error('Activate failed:', activateResp.status, await activateResp.text());
    process.exit(1);
  }
  const activated = await activateResp.json();
  console.log('Active:', activated.active);

  console.log('Verifying credentials survived the PUT...');
  const getResp = await fetch(`${N8N_URL}/api/v1/workflows/${WORKFLOW_ID}`, {
    headers: { 'X-N8N-API-KEY': N8N_KEY },
  });
  const current = await getResp.json();
  const withCreds = current.nodes.filter((n) => n.credentials && Object.keys(n.credentials).length > 0);
  console.log('Nodes with credentials attached:', withCreds.map((n) => n.name));
  const disabled = current.nodes.filter((n) => n.disabled);
  console.log('Disabled nodes:', disabled.map((n) => n.name));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
