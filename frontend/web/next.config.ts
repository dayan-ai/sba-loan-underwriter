import type { NextConfig } from "next";
import { resolve } from "node:path";

/*
 * Production is a pure static export (`output: 'export'`): this app is
 * built to static HTML/CSS/JS and served by nginx (Dockerfile, nginx.conf),
 * which also proxies `/api/*` to the API server (frontend/server/server.mjs
 * hosting frontend/index.mjs). Next.js itself never runs a server in
 * production, and apart from direct-to-Storage uploads this app never talks
 * to Supabase -- every request goes to the same-origin `/api/*` contract,
 * with cookies (HttpOnly/Secure/SameSite=Strict) doing the auth work. See
 * src/lib/api.ts.
 *
 * `output: 'export'` and `rewrites()` cannot be used together -- not just in
 * production, but even in `next dev` (confirmed against this exact installed
 * version's own docs: node_modules/next/dist/docs/01-app/02-guides/
 * static-exports.md, "Unsupported Features" -- using either at once errors
 * out, the same as setting `export const dynamic = 'error'`). So the two
 * modes are mutually exclusive by branching on NODE_ENV (which `next dev`
 * and `next build`/`next start` set automatically, not something we set
 * ourselves): dev runs as a normal (non-exported) Next.js server with a
 * rewrite proxy so `/api/*` reaches the local backend on the SAME origin the
 * browser sees (this preserves the same-origin-cookie property locally, the
 * same reason nginx routes it that way in production -- see
 * frontend/server/server.mjs for what's on the other end); production sets
 * `output: 'export'` and defines no rewrites at all.
 */
const isDev = process.env.NODE_ENV !== "production";

// frontend/server/server.mjs's default port. Override with
// NEXT_DEV_API_PROXY if it's run on a different one.
const DEV_API_PROXY_TARGET =
  process.env.NEXT_DEV_API_PROXY || "http://localhost:8787";

/*
 * Public demo switch (docs/DEMO.md; set only by `npm run build:demo`). Always
 * defined here so the bundler sees a constant: a normal build inlines "" and
 * can drop the demo-only code paths and data instead of shipping them inert.
 */
const isDemo = process.env.NEXT_PUBLIC_DEMO_MODE === "1";
const env = { NEXT_PUBLIC_DEMO_MODE: isDemo ? "1" : "" };
const repositoryRoot = resolve(process.cwd(), "../..");
// The bundler keeps the (inert) demo modules, but a normal build swaps the
// ~200 KB of synthetic demo data for an empty list so it is not shipped.
const turbopack: NextConfig["turbopack"] = isDemo
  ? { root: repositoryRoot }
  : {
      root: repositoryRoot,
      resolveAlias: { "@/lib/demo/cases.generated.json": "./src/lib/demo/cases.none.json" },
    };

const nextConfig: NextConfig = isDev
  ? {
      env,
      turbopack,
      async rewrites() {
        return [
          {
            source: "/api/:path*",
            destination: `${DEV_API_PROXY_TARGET}/api/:path*`,
          },
        ];
      },
    }
  : {
      env,
      turbopack,
      output: "export",
    };

export default nextConfig;
