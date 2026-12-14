# Releasing

Releases are built from `main` by one script and published as a GitHub Release. Every asset comes
from committed, synthetic inputs; nothing needs credentials, a paid service or real data.

## What a release contains

| Asset | Built from | Check |
|---|---|---|
| `sba-loan-underwriter-<tag>-browser-demo.zip` | `npm run build:demo` (`frontend/web/out`) plus `serve.mjs` (`frontend/web/scripts/serve-static.mjs`), `README.txt`, `LICENSE` | Unzip, run `node serve.mjs`, open `http://localhost:8080/`, process the synthetic PDFs |
| `sba-loan-underwriter-<tag>-synthetic-pdfs.zip` | `synthetic/out/cypress-ridge` and `synthetic/out/trailhead-projection` (PDFs and `ground-truth.json`) | Byte-reproducible (sorted entries, fixed timestamps) |
| `sample-report-<case>.md` | `examples/browser-demo/*.md`, written by `frontend/web/scripts/release-samples.mts` with the shipped parser | `npm run samples:check` (also in CI) |
| `RELEASE_NOTES.md` | `docs/releases/<tag>.md` | Reviewed in the release PR |
| `SHA256SUMS.txt` | All of the above | `sha256sum -c SHA256SUMS.txt` |

There is **no npm package**. All three manifests (`/`, `frontend/server`, `frontend/web`) are private
applications. The closest reusable part, the dependency-free `review/` evidence engine, is still tied
to this project's memo schema, with no documented, versioned API and no install test. Publishing it now
would add a listing, not a usable library. Revisit this once that module has a stable API of its own.

## Steps

1. **Prepare** on a branch. Bump `version` in `package.json` and `frontend/web/package.json`, move
   `[Unreleased]` in `CHANGELOG.md` under the new version, and add `docs/releases/v<version>.md`.
2. **Verify locally.** Use Node 22.18 or later, and put npm caches and temp files on a drive with space:
   ```bash
   npm ci && npm run typecheck && npm run coverage            # root suites (needs npm ci --prefix frontend/server)
   cd frontend/web && npm ci && npm run typecheck && npm run lint && npm test && npm run samples:check
   cd ../.. && node scripts/build-release.mjs                 # builds the demo and dist/release/<tag>/
   ```
3. **Smoke-test the demo ZIP.** Unzip it into an empty folder, run `node serve.mjs`, open
   `http://localhost:8080/` and process both synthetic cases from the PDF ZIP. The figures should match
   `sample-report-*.md`, and no request should carry PDF bytes (check DevTools → Network).
4. **Open a pull request**, wait for CI to pass, and merge it pinned to the verified head:
   `gh pr merge <n> --squash --match-head-commit <full sha>`.
5. **Tag the merge commit** with `git tag -a v<version> -m "v<version>" <merge sha>` and
   `git push origin v<version>`. `.github/workflows/release.yml` then rebuilds the assets from the tag,
   checks their checksums and creates a **draft** release with the assets and notes.
6. **Review the draft** on GitHub. Its `SHA256SUMS.txt` entries for the synthetic ZIP and the sample
   reports should match your local build; the demo ZIP differs only by Next.js build ids. Then publish.

To skip the workflow, publish the locally built assets with `gh release create v<version>
dist/release/v<version>/* --verify-tag --title "v<version>" --notes-file docs/releases/v<version>.md`.

## Hosted demo

The Vercel project (Hobby plan, $0) builds `frontend/web` with `npm run build:demo` on every push to
`main`; `frontend/web/vercel.json` holds the build settings and security headers. A release does not
change the URL. After merging, check that https://loan-underwriter.vercel.app/ serves the new build.
