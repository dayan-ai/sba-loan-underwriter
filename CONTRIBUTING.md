# Contributing

Thanks for looking. This is a prototype for preparing **drafts** of SBA 7(a) credit memos for human
review. Contributions must keep it that way: no automated approval or rejection, no claims of SBA,
regulatory or fair-lending compliance, and **synthetic data only** — never real borrower documents,
names or figures, in code, fixtures, issues or pull requests.

## Set up

Node.js 22 (see `.nvmrc`); Python 3.12 with `pip install -r synthetic/requirements.txt` only if you
change the synthetic documents.

```bash
npm ci && npm ci --prefix frontend/server
npm test                 # offline suites, examples check, guardrail eval, workflow check
npm run test:server      # Express host
npm run typecheck        # review/ and n8n/lib/ (JSDoc + tsc --checkJs)
npm run coverage         # everything above under c8
(cd frontend/web && npm ci && npm run typecheck && npm run lint && npm test && npm run samples:check)
```

No API keys or network access are needed for any of these.

## Making a change

- Keep `n8n/lib/*.js` free of `import`/`require`: the files are inlined into n8n Code nodes.
- If a change alters what the review layer or pipeline produces, regenerate and commit the stored
  outputs: `npm run demo` (writes `examples/`) and `npm run eval` (writes `eval/RESULTS.md`). CI fails
  when they are stale.
- Add a check for every behaviour you change; a new guardrail also gets an evaluation case in
  `eval/cases.json`, labelled honestly (mocked model behaviour unless it is a stored real run).
- Changes to `supabase/schema.sql` must stay re-runnable on an existing project; `selftest-rls.mjs`
  covers new and upgraded projects.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/)
  (`fix(review): …`, `feat(eval): …`).

## Security

Do not open public issues for vulnerabilities; see [`SECURITY.md`](SECURITY.md).

By contributing you agree that your contribution is licensed under the MIT License of this project.

Releases follow [`docs/RELEASING.md`](docs/RELEASING.md).
