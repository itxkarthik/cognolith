# Continuous integration

Three workflows run on GitHub-hosted runners:

| Workflow | When | What it checks |
| --- | --- | --- |
| **Quality** (`quality.yml`) | Every pull request and push to `main` | Backend tests, Ruff, BasedPyright, Python and pnpm audits; frontend tests, lint, type check and build; production image builds |
| **End-to-end** (`e2e.yml`) | Pull requests and pushes to `main` that change code (not only docs), or started by hand | The whole stack with real Ollama models, driven by Playwright on desktop and mobile Chromium |
| **Release Images** (`release.yml`) | Tags matching `v*` | Publishes versioned backend and frontend images to GHCR |

## End-to-end workflow

The workflow uses no repository secrets and nothing persists between runs, so it is safe for pull requests from forks.

1. Two jobs run in parallel, one per Playwright project (`desktop-chromium`, `mobile-chromium`). A failure in one does not stop the other.
2. Each job starts PostgreSQL, Mailpit, the backend, the frontend and Ollama with `scripts/e2e-stack.sh up`. The script waits until the backend reports both models installed and the sign-in page loads. It fails straight away if a model pull fails, instead of waiting for the timeout.
3. Playwright runs that job's project. Failures show up as annotations on the pull request. Tests retry twice in CI, and a test that passes on a retry is reported as flaky.
4. The `e2e report` job merges both runs into one HTML report and writes a results table, listing any failed tests, to the run summary.

A new push to a pull request cancels the suite still running for its previous commit. Runs on `main` always finish.

### Caching

| What | How | Key |
| --- | --- | --- |
| Backend and frontend images | Docker layer cache in the GitHub Actions cache (`type=gha`), set in `.github/e2e/docker-compose.ci.yml` | Scopes `e2e-backend` and `e2e-frontend` |
| Ollama models (about 1.6 GB) | `actions/cache` on `.e2e/ollama-models` | The chat and embedding model names |
| Chromium | `actions/cache` on `~/.cache/ms-playwright` | The Playwright version |
| pnpm packages | `actions/setup-node` | `pnpm-lock.yaml` |

To change a model, edit `OLLAMA_CHAT_MODEL` or `OLLAMA_EMBEDDING_MODEL` at the top of `e2e.yml`; the model cache key follows them. To throw the model cache away without changing models, bump the `-v1` suffix of its key.

### When a run fails

| Artifact | Contents | Kept |
| --- | --- | --- |
| `playwright-report` | One HTML report for both projects, with the trace, screenshot and video of each failed test | 14 days |
| `service-logs-<project>` | One log per service (backend, frontend, db, mailpit, ollama, ollama-models), uploaded only when that job fails | 7 days |
| `blob-report-<project>` | The raw results of one project, which the report job merges | 7 days |

Unzip `playwright-report` and open it with `pnpm --dir frontend exec playwright show-report <folder>`. Each failed test links to its trace, which opens in the Playwright trace viewer.

## Running the suite locally

CI and local runs use the same script, so a CI failure reproduces with the same steps:

```bash
pnpm --dir frontend run test:e2e:install   # once: installs Chromium
scripts/e2e-stack.sh up                    # builds, starts, waits for the app and models
pnpm --dir frontend run test:e2e           # both projects; add --project=mobile-chromium for one
scripts/e2e-stack.sh down                  # saves service logs to .e2e/logs, stops the containers
```

The script drives your normal `docker compose` stack. The tests sign up throwaway accounts in its database, and `down` keeps the database and model volumes. Because every test signs up a new account, `up` raises `SIGNUP_RATE_LIMIT` to 1000/hour unless you set it yourself; start the stack again with `docker compose` to return to your usual limit.

---

[Back to README](../README.md)
