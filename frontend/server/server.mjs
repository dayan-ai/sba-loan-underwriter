/*
 * Express host for the frontend API. Replaces the AWS Lambda Function URL
 * (retired 2026-09-25): each /api/* request is adapted to the Lambda event
 * shape that ../index.mjs's `handler` has always taken, and its response
 * adapted back. The handler is unchanged, so every check in
 * scripts/selftest-uploads.mjs still applies to production as-is;
 * scripts/selftest-server.mjs covers this adapter.
 *
 *   node frontend/server/server.mjs          (listens on PORT, default 8787)
 *
 * Config: real environment > <repo>/.env, as for every
 * script here (scripts/lib/env.mjs); see .env.example, "Frontend API".
 */
import express from 'express';
import { pathToFileURL } from 'node:url';
import { need, optional, secret } from '../../scripts/lib/env.mjs';

process.env.SUPABASE_URL = secret('SUPABASE_URL');
process.env.SUPABASE_ANON_KEY = secret('SUPABASE_ANON_KEY');
process.env.N8N_WEBHOOK_URL = optional('N8N_WEBHOOK_URL') || need('N8N_BASE_URL').replace(/\/+$/, '') + '/webhook/loan-job';
process.env.N8N_WEBHOOK_SECRET = secret('N8N_WEBHOOK_SECRET');
process.env.UPLOAD_TICKET_SECRET = secret('UPLOAD_TICKET_SECRET');

// Imported only after the env is set: index.mjs reads its config at module load.
const { handler } = await import('../index.mjs');

// The cap the Lambda Function URL enforced. Only small JSON bodies are
// expected: documents go browser -> Storage directly, never through here.
const MAX_BODY = '6mb';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');

  app.get('/healthz', (req, res) => res.json({ ok: true }));

  app.use('/api', express.raw({ type: () => true, limit: MAX_BODY }), async (req, res, next) => {
    try {
      const body = Buffer.isBuffer(req.body) && req.body.length ? req.body : null;
      const cookieHeader = req.headers.cookie || '';
      const result = await handler({
        rawPath: req.originalUrl.split('?')[0],
        requestContext: { http: { method: req.method } },
        headers: req.headers,
        cookies: cookieHeader ? cookieHeader.split(';').map((s) => s.trim()) : [],
        body: body ? body.toString('base64') : undefined,
        isBase64Encoded: Boolean(body),
      });
      res.status(result.statusCode);
      for (const [k, v] of Object.entries(result.headers || {})) res.setHeader(k, v);
      // One Set-Cookie header per cookie; setHeader would keep only the last.
      for (const c of result.cookies || []) res.append('Set-Cookie', c);
      if (result.body === undefined) return res.end();
      res.end(result.isBase64Encoded ? Buffer.from(result.body, 'base64') : result.body);
    } catch (err) {
      next(err);
    }
  });

  app.use((req, res) => res.status(404).json({ error: 'Not found.' }));

  // All four parameters are required: Express identifies error handlers by arity.
  app.use((err, req, res, next) => {
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request too large.' });
    if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: 'Bad request.' });
    console.error(err);
    res.status(500).json({ error: 'Server error.' });
  });

  return app;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = Number(optional('PORT', '8787'));
  const server = createApp().listen(port, () => console.log('api server on http://localhost:' + port));
  const shutdown = () => server.close(() => process.exit(0));
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
