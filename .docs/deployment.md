# Self-hosted deployment

Local development continues to use `docker-compose.yml`. Deployment uses `docker-compose.production.yml`, published images, an external TLS-enabled PostgreSQL database, real SMTP, persistent uploads, and persistent Ollama models.

Create the production environment file and replace every placeholder:

```bash
cp .env.production.example .env.production
docker compose --env-file .env.production -f docker-compose.production.yml config
docker compose --env-file .env.production -f docker-compose.production.yml up -d
```

Run smoke checks after startup or upgrade:

```bash
sh scripts/release/smoke.sh
# Windows PowerShell
./scripts/release/smoke.ps1
```

With `SMOKE_EMAIL` and `SSE_CHECK_PASSWORD` set to an account, the smoke checks also stream one chat reply and fail if it arrives in one burst (a buffering proxy). The reply goes to that account's "SSE streaming check" chat. The stream is fetched through the frontend inside the Compose network by default; set `SMOKE_STREAM_URL` to your public URL to cover any proxy in front:

```bash
SMOKE_EMAIL=you@example.com SSE_CHECK_PASSWORD='...' SMOKE_STREAM_URL=https://your-host sh scripts/release/smoke.sh
```

The frontend's `/api/v1` rewrite streams replies as they arrive; its `proxyTimeout` limits idle time, and the backend sends a keep-alive every 15 seconds, so long answers are not cut off. To keep the Next.js rewrite off the streaming path, `deploy/proxy/` has nginx and Caddy examples that send the chat stream routes straight to the backend, unbuffered.

Deployment notes:

- Chat generation claims, cancel requests and the document processing queue are kept in PostgreSQL, so `BACKEND_WORKERS` can be raised above 1, or the backend run as several replicas. Either way rate limits need `REDIS_URL`, since in-memory counters are per process. The backend refuses to start with several workers and no reachable Redis; it cannot tell that it has replicas, so set `REDIS_URL` for those yourself. Several workers also need a fixed `SECRET_KEY`, so every worker accepts the same sign-ins.
- The Compose network uses the fixed subnet `172.30.0.0/24` so the backend can trust the frontend's forwarded client IP. Recreate the stack with `down` and `up -d` after upgrading from a release without it.
- If another reverse proxy (nginx, Caddy) sits in front of the frontend or the backend, add its address to `FORWARDED_ALLOW_IPS`, or every user shares one rate-limit bucket.
- Use `scripts.reindex_embeddings` when changing to an embedding model with a different vector size; the backend refuses to start until the sizes match.

For the bundled local PostgreSQL service, create a compressed backup with a checksum before migrations or upgrades:

```bash
sh scripts/release/backup.sh
```

Restore into a clean local database volume, then apply current migrations:

```bash
sh scripts/release/restore.sh backups/cognolith-YYYYMMDDTHHMMSSZ.sql.gz
```

For production external PostgreSQL, use the provider's snapshot and point-in-time recovery tools. Test restore procedures before relying on them. Roll back application images by pinning `COGNOLITH_BACKEND_IMAGE` and `COGNOLITH_FRONTEND_IMAGE` to the previous release tag; restore the database first when a migration is not backward compatible.

To publish a release, verify `main`, create an annotated `v*` tag, and push it:

```bash
git tag -a v0.2.0 -m "Cognolith v0.2.0"
git push origin v0.2.0
```

## Verify a build

```bash
docker compose build frontend backend
docker compose --profile ai up -d
docker compose --profile ai ps
curl http://localhost:3000/health/ready
```

Audit the pinned production dependencies with the same thresholds used by CI:

```bash
pnpm audit --prod --audit-level high
docker compose exec backend pip-audit -r /usr/src/app/requirements.txt
```

Frontend audit fixes must update both `frontend/package.json` and
`pnpm-lock.yaml`. Run `pnpm install` from the repository root after changing
dependency versions or workspace overrides, then commit the regenerated
lockfile. Keep audit tooling in development dependencies so it is not installed
in production images.

---

[Back to README](../README.md)
