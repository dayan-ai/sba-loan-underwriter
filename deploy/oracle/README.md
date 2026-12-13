# Deploying to Oracle Cloud (Always Free, Ampere A1 / arm64)

This runbook deploys the whole pipeline — frontend, API, n8n and Supabase — on
one Oracle Cloud Always Free Ubuntu VM using `docker compose` (any Linux host
with Docker works the same way).

```
                 Internet (443)
                       │
                    Caddy ── TLS (Let's Encrypt)
          ┌────────────┼──────────────────────────────┐
  app.example.com                               n8n.example.com
    │                                             │  (webhook routes blocked)
    ├─ /supabase/storage/v1/object/upload/sign/* ─┼──► Supabase Kong ─► Storage
    └─ everything else ─► web (nginx)             │        (self-hosted, same VM,
                            ├─ static Next.js      ▼         its own compose stack)
                            └─ /api/* ─► api (Express) ──► n8n ──► Anthropic / Groq / Google
                                          │                 │
                                          └──► Supabase ◄───┘   n8n-db (Postgres)
```

Only Caddy is published (80/443). Supabase's Studio, database and APIs stay
private; the one public Supabase route is the signed-upload path, served on
the app's own origin so browser uploads need no CORS.

> **Status.** The Docker Compose, Caddy and nginx configuration below was
> written and statically checked (YAML parsed, environment coverage
> cross-checked, every image confirmed to publish a `linux/arm64` build) but
> has **not been run on a real VM yet**. Expect the first run to surface
> small issues; the checks at each step are there to catch them early.

---

## 0. Before you start

You need:

- **An Oracle Cloud account.** Consider upgrading it to Pay-As-You-Go:
  Always Free resources stay free, but PAYG accounts are exempt from Oracle's
  reclamation of idle Always Free instances (a mostly-idle underwriting tool
  would qualify) and usually get A1 capacity more easily. Set a budget alert
  at $1 so nothing billable slips in.
- **A domain name** with two DNS names you control, e.g. `app.example.com`
  and `n8n.example.com`. HTTPS is not optional here: the session cookies are
  `Secure`, so browsers won't store them over plain `http://` on a public IP,
  and sign-in would appear to work but silently fail.
- Your **Anthropic** and **Groq** API keys, and access to the **Google Cloud**
  project that owns the n8n OAuth client (Drive / Docs / Sheets).
- This repository (or your fork of it) cloned onto the VM. If you keep
  deployment-specific changes, keep them in a *private* fork and run a secret
  scanner before every push, as the header of `.gitignore` says.

## 1. Create the VM

In the Oracle console, **Compute → Instances → Create instance**:

| Setting | Value |
|---|---|
| Image | Canonical Ubuntu 24.04 (the aarch64 build is chosen for Ampere shapes) |
| Shape | `VM.Standard.A1.Flex` — 4 OCPUs, 24 GB RAM (the full Always Free allowance) |
| Boot volume | 100 GB (Always Free includes 200 GB of block storage in total) |
| Networking | New or existing VCN, public subnet, **assign a public IPv4 address** |
| SSH keys | Upload your public key |

"Out of host capacity" is a common error for A1 shapes: retry later, try a
different availability domain, or upgrade to PAYG (step 0).

## 2. Open ports 80 and 443

Two separate firewalls, and both must allow the traffic:

1. **VCN security list** (Networking → Virtual Cloud Networks → your VCN →
   Security Lists → Default): add ingress rules for TCP **80** and **443**
   from `0.0.0.0/0`. Restrict the existing port 22 rule to your own IP.
2. **The VM's own iptables.** Oracle's Ubuntu images ship rules that reject
   everything except SSH:

   ```bash
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
   sudo netfilter-persistent save
   ```

   Don't turn on `ufw`: Docker writes its own iptables rules for published
   ports and bypasses it, so it would give a false sense of what's blocked.
   Keep internal services unpublished instead, as these compose files do.

## 3. Point DNS at the VM

Create `A` records for `app.example.com` and `n8n.example.com` → the VM's
public IP. Caddy can only obtain certificates once these resolve.

## 4. Install Docker

```bash
sudo apt-get update && sudo apt-get install -y ca-certificates curl git
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}") stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker "$USER"     # then log out and back in
```

Check: `uname -m` prints `aarch64`, and `docker run --rm hello-world` works.

## 5. Get the code

```bash
git clone <your-fork-url> ~/sba-loan-underwriter
```

Build every image **on the VM itself**. Cross-building arm64 images on an
x86 laptop runs under QEMU emulation and is very slow for the Next.js build.

## 6. Self-host Supabase

Use Supabase's official Docker setup, run as its own compose project next to
this one. Follow the current **Supabase self-hosting guide** for details;
the parts specific to this app are below.

```bash
git clone --depth 1 https://github.com/supabase/supabase /tmp/supabase-src
sudo mkdir -p /opt/supabase && sudo chown "$USER" /opt/supabase
cp -r /tmp/supabase-src/docker/. /opt/supabase/
cp /opt/supabase/.env.example /opt/supabase/.env && chmod 600 /opt/supabase/.env
```

In `/opt/supabase/.env`:

- Replace **every** default secret the guide lists — at least
  `POSTGRES_PASSWORD`, `JWT_SECRET`, `ANON_KEY`, `SERVICE_ROLE_KEY`,
  `DASHBOARD_USERNAME`, `DASHBOARD_PASSWORD`, `SECRET_KEY_BASE`,
  `VAULT_ENC_KEY`. `ANON_KEY` and `SERVICE_ROLE_KEY` are JWTs signed with
  `JWT_SECRET`; generate them the way the guide describes.
- `DISABLE_SIGNUP=true` — accounts are created only by
  `scripts/provision-tenant.mjs` (the self-hosted equivalent of
  `supabase/SETUP.md` step 2).
- `JWT_EXPIRY=3600` — keep it short (same reason as SETUP.md step 2).
- `SITE_URL=https://app.example.com`
- `API_EXTERNAL_URL` and `SUPABASE_PUBLIC_URL`: `http://localhost:8000` —
  nothing of Supabase except signed uploads is public, and you'll open Studio
  through an SSH tunnel.

In `/opt/supabase/docker-compose.yml`, prefix **every** published port with
`127.0.0.1:` (Kong's 8000/8443, the pooler's 5432/6543, and any others), so
none of them listens on the public interface even if a firewall rule is ever
loosened.

```bash
cd /opt/supabase
docker compose pull          # fails with "no matching manifest for linux/arm64" if any image lacks an arm64 build
docker compose up -d
docker compose ps            # wait until every service is healthy
docker network ls | grep supabase   # note the network name; normally supabase_default
```

Apply this app's schema. Wait until the `storage` service is healthy first,
because the schema adds policies to Storage's own tables:

```bash
docker compose exec -T db psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  < ~/sba-pipeline/supabase/schema.sql
```

`schema.sql` is idempotent and also creates the private `loan-documents`
bucket. If it fails on a Storage permission, re-run it with
`-U supabase_admin`.

Studio, when you need it: `ssh -L 8000:127.0.0.1:8000 ubuntu@<vm-ip>`, then
open http://localhost:8000 and sign in with the dashboard credentials.

## 7. Configure the stack

```bash
cd ~/sba-pipeline/deploy/oracle
cp .env.example .env && chmod 600 .env
nano .env
```

Every setting is explained in `.env.example`. `SUPABASE_ANON_KEY` and
`SUPABASE_SERVICE_ROLE_KEY` are the `ANON_KEY` and `SERVICE_ROLE_KEY` from
step 6. Generate `UPLOAD_TICKET_SECRET`, `N8N_ENCRYPTION_KEY` and
`N8N_DB_PASSWORD` fresh with `openssl rand -hex 32`. Back up
`N8N_ENCRYPTION_KEY` somewhere safe outside the VM.

```bash
docker compose config --quiet   # prints an error naming any required setting that's missing
```

## 8. Build and start

```bash
docker compose up -d --build     # the first build takes a few minutes on A1
docker compose ps                # everything "running", api "healthy"
docker compose exec caddy caddy validate --config /etc/caddy/Caddyfile
docker compose logs -f caddy     # watch both certificates get issued
```

From your laptop:

```bash
curl -sI https://app.example.com | head -1                  # HTTP/2 200
curl -s https://app.example.com/api/me                      # {"error":"Not logged in."}
curl -s -o /dev/null -w '%{http_code}\n' https://n8n.example.com/webhook/loan-job   # 404: webhook not public
```

## 9. Set up n8n

**Restrict the n8n editor.** n8n holds `SUPABASE_SERVICE_ROLE_KEY` and the AI and Google credentials,
and its login page is the only thing protecting them. Do not leave `n8n.example.com` open to the
internet: allow only your own IP addresses in the Caddyfile (a `remote_ip` matcher in front of the
editor, keeping `/webhook/*` reachable for the API over the internal network) or put the editor behind
a VPN such as WireGuard or Tailscale.

The workflow is generated from this repository. `node n8n/build-workflow.mjs --check` validates it
without writing anything.

1. Open https://n8n.example.com and create the owner account.
2. In Google Cloud Console → Credentials → your OAuth client, add the
   redirect URI `https://n8n.example.com/rest/oauth2-credential/callback`.
   Move the OAuth consent screen out of **Testing**, or these credentials
   will keep expiring every 7 days.
3. Create the credentials the workflow uses:
   - Header Auth **Webhook Shared Secret**: name `X-Webhook-Secret`, value =
     `N8N_WEBHOOK_SECRET` from step 7
   - Header Auth **Anthropic x-api-key**: name `x-api-key`, value = your Anthropic key
   - Header Auth **Groq Bearer Token**: name `Authorization`, value = `Bearer <your Groq key>`
   - **Google Sheets OAuth2 API**, **Google Docs OAuth2 API**,
     **Google Drive OAuth2 API**. Before connecting each one, check that its
     "OAuth Redirect URL" field shows your domain, not `localhost`.
4. On your laptop, put each credential's id (from its URL) into
   the repository's `.env` (`N8N_CRED_*`, see `.env.example`), then:
   ```bash
   node n8n/build-workflow.mjs
   ```
   Import `n8n/sba-extraction.workflow.json` (Workflows → Import from File),
   check each node shows its credential, and **activate** it.
5. For later updates, create an API key (Settings → n8n API) and set
   `N8N_BASE_URL=https://n8n.example.com`, `N8N_API_KEY` and
   `N8N_WORKFLOW_ID` in `.env`. From then on:
   `node n8n/build-workflow.mjs && node n8n/push-workflow.mjs`.

## 10. Create tenants and verify isolation

The operator scripts run on the VM inside a throwaway Node container attached
to Supabase's network, so no Node install and no public Supabase API are needed:

```bash
cd ~/sba-pipeline
cat > .env <<'EOF'
SUPABASE_URL=http://kong:8000
SUPABASE_ANON_KEY=<ANON_KEY from step 6>
SUPABASE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY from step 6>
EOF
chmod 600 .env
# use the network name you noted in step 6 if it isn't supabase_default
alias sbanode='docker run --rm -it --network supabase_default -v "$PWD":/app -w /app node:22-alpine node'

sbanode scripts/provision-tenant.mjs --org "Bank A" --email alice@bank-a.example
sbanode scripts/provision-tenant.mjs --org "Bank A" \
  --drive-folder <folder-id> --sheet-id <sheet-id> --template-doc <doc-id>
sbanode scripts/probe-tenant-isolation.mjs
```

The provisioning command prints each new user's password once. **Don't put
real borrower data on the new stack until `probe-tenant-isolation.mjs`
passes** (`supabase/SETUP.md`, step 5).

## 11. End-to-end test

Sign in at https://app.example.com as the user from step 10 and upload the
synthetic cypress-ridge set (`synthetic/out/`). The job should reach **done**
with working Google Doc/Sheet links and a PDF download, and extraction should
match the known ground truth (DSCR 0.9583 / 1.3333, LTV 72.5%). If the upload
fails, check the browser console first: the signed upload URLs must start
with `https://app.example.com/supabase/storage/v1/`.

## 12. Backups

Nothing here is backed up by Oracle. Run a nightly job from root's crontab
(`sudo crontab -e`) that dumps both databases and archives Supabase's stored
files, then copies the result off the VM, for example to OCI Object Storage
(part of Always Free) with the OCI CLI or `rclone`:

```bash
#!/usr/bin/env bash
set -euo pipefail
d=/var/backups/sba/$(date +%F); mkdir -p "$d"
docker compose -f /opt/supabase/docker-compose.yml exec -T db pg_dump -U postgres -d postgres -Fc > "$d/supabase.dump"
docker compose -f /home/ubuntu/sba-pipeline/deploy/oracle/docker-compose.yml exec -T n8n-db pg_dump -U n8n -d n8n -Fc > "$d/n8n.dump"
tar -czf "$d/supabase-storage.tgz" -C /opt/supabase/volumes storage
# then copy "$d" off the VM, and prune old local copies
```

A backup isn't proven until you've restored it once. Do a test restore into
a scratch database, and check that it contains `auth.users` and
`storage.objects` as well as this app's tables. If `pg_dump` reports
permission errors on Supabase's own schemas, dump as `-U supabase_admin`.

## 13. Day-to-day operations

- **Deploy an update:** `cd ~/sba-pipeline && git pull && cd deploy/oracle && docker compose up -d --build`
- **Logs:** `docker compose logs -f api` (or `web`, `n8n`, `caddy`); they rotate at 3 × 10 MB per service.
  The API writes one JSON line per request; find a user-reported error by its `reference` id
  (`docker compose logs api | grep <id>`). `LOG_LEVEL=error` keeps only errors.
- **n8n upgrades:** change `N8N_VERSION` deliberately, after a backup; don't track `latest`
- **OS updates:** Ubuntu's unattended-upgrades is on by default; reboot occasionally for kernel updates (all services restart on their own)

---

### Supabase Cloud instead of self-hosting

If you'd rather keep Supabase managed, skip step 6 and follow
`supabase/SETUP.md`. Then:

- In `.env`, set both `SUPABASE_URL` and `SUPABASE_PUBLIC_URL` to
  `https://<project-ref>.supabase.co`.
- In `docker-compose.yml`, remove `supabase` from the `networks:` of `caddy`,
  `api` and `n8n`, and delete the top-level `networks:` block.
- In `Caddyfile`, delete the `@signedUploads` matcher and its `handle` block, and add
  `https://<project-ref>.supabase.co` to the Content-Security-Policy `connect-src` (the browser then
  uploads straight to Supabase Cloud instead of the same-origin `/supabase/` route).
- In step 10, run the scripts from your laptop with `.env` pointing at the project.

The trade-off: Supabase's free plan pauses projects after a period of
inactivity (the project's hostname stops resolving until it is resumed).
Self-hosting doesn't pause, but you become responsible for
updates and backups (step 12).
