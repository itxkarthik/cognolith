<p align="center">
  <img src=".docs/img/logo_img.png" alt="Cognolith - connected notes, graph, search, and local AI" width="100%" />
</p>

<h1 align="center">Cognolith</h1>

<p align="center">
  <b>A self-hosted knowledge workspace: linked Markdown notes, document ingestion, hybrid search,<br/>a knowledge graph, and chat grounded in your own data, all on your own hardware.</b>
</p>

<p align="center">
  <a href="https://github.com/itxkarthik/cognolith/actions/workflows/quality.yml"><img src="https://github.com/itxkarthik/cognolith/actions/workflows/quality.yml/badge.svg?branch=main" alt="Quality checks" /></a>
  <a href="https://github.com/itxkarthik/cognolith/actions/workflows/e2e.yml"><img src="https://github.com/itxkarthik/cognolith/actions/workflows/e2e.yml/badge.svg?branch=main" alt="End-to-end tests" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="MIT license" /></a>
  <img src="https://img.shields.io/badge/Next.js-16-black?logo=nextdotjs" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/FastAPI-Python%203.12-009688?logo=fastapi&logoColor=white" alt="FastAPI on Python 3.12" />
  <img src="https://img.shields.io/badge/PostgreSQL-16%20%2B%20pgvector-336791?logo=postgresql&logoColor=white" alt="PostgreSQL 16 with pgvector" />
  <img src="https://img.shields.io/badge/AI-Ollama%20(local)-white?logo=ollama&logoColor=black" alt="Local AI through Ollama" />
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#development">Development</a> ·
  <a href="#documentation">Documentation</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset=".docs/img/screenshots/dashboard-dark.png" />
  <source media="(prefers-color-scheme: light)" srcset=".docs/img/screenshots/dashboard-light.png" />
  <img src=".docs/img/screenshots/dashboard-dark.png" alt="Cognolith home: note, document, link and chat counts, recent notes, documents, and an ask-your-workspace panel" />
</picture>

## Why Cognolith

- **Your data stays with you.** Notes, documents, embeddings and chat history live in your PostgreSQL database. Models run locally through [Ollama](https://ollama.com); nothing is sent to a hosted AI service.
- **Notes and documents are equal citizens.** Write linked Markdown notes, drop in PDFs and Office files, and search or chat across both through one hybrid index and one graph.
- **Built to run, not just to demo.** Versioned migrations, CSRF-protected session auth, email verification, rate limiting, offline note edits, background document processing, health checks, and CI on every pull request.

## Contents

- [Screenshots](#screenshots)
- [Features](#features)
- [Tech stack](#tech-stack)
- [Architecture](#architecture)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Development](#development)
- [Testing](#testing)
- [Project structure](#project-structure)
- [Documentation](#documentation)
- [Contributing](#contributing)
- [License](#license)

## Screenshots

| Notes with live preview, links and backlinks | Document library with extraction and AI summary |
| --- | --- |
| ![Markdown note editor with outline, outgoing links and backlinks](.docs/img/screenshots/notes.png) | ![Document library with upload, status and a summary of the selected PDF](.docs/img/screenshots/documents.png) |
| **Chat grounded in your workspace, with sources** | **Knowledge graph of notes, documents and tags** |
| ![Chat answer about an uploaded RFC, citing it as a source](.docs/img/screenshots/chat.png) | ![Graph view with a selected note and its connections](.docs/img/screenshots/graph.png) |
| **Hybrid search across notes, documents and chats** | **Per-account local AI settings** |
| ![Search results for "replication" across documents and notes](.docs/img/screenshots/search.png) | ![Local AI settings with chat model, embedding model and Ollama status](.docs/img/screenshots/settings.png) |

<p align="center">
  <img src=".docs/img/screenshots/mobile-home.png" alt="Home screen on a phone" width="260" />
  &nbsp;&nbsp;
  <img src=".docs/img/screenshots/mobile-note.png" alt="Note editor on a phone" width="260" />
  <br/><sub>The whole workspace works on phones, with a bottom navigation bar and a full-screen editor.</sub>
</p>

## Features

**Notes**
- Markdown editor with Obsidian-style live preview, outline, word count and version history
- `[[Wiki links]]` with backlinks, automatically turned into graph relationships
- Nested folders, tags, templates and daily notes
- Offline edits are queued and synced later; conflicting edits surface as a choice instead of being overwritten
- Trash with restore

**Documents**
- Ingests PDF, DOCX, PPTX, EPUB, HTML, CSV, Markdown and plain text, and saves web pages by URL
- Text recognition (Tesseract) for images and scanned PDFs
- Extraction, chunking, embeddings and summaries run in the background; uploads return immediately

**Search and chat**
- Hybrid search: PostgreSQL full-text matching plus pgvector semantic retrieval, across documents, notes and chats
- Streaming chat that answers from your documents and notes, cites its sources, and can be stopped, retried or edited
- Ask questions about the open note directly from the editor
- Per-account choice of chat model from those installed in Ollama

**Knowledge graph**
- Full and local graph views of notes, documents and tags, with depth and type filters
- Manual `related`, `parent` and `child` links in addition to wiki links

**Accounts, security and backup**
- Isolated workspaces per account, with six-digit email verification that signs you straight in, and optional two-factor sign-in
- Session cookies with CSRF protection, per-IP and per-account sign-in rate limits, and a list of signed-in devices
- Optional Google Drive backups to the hidden app-data folder, with scheduled snapshots, retention and verified restore

## Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, Zustand, Vitest, Playwright |
| Backend | FastAPI, SQLModel, Alembic, Python 3.12, pytest, Ruff, BasedPyright |
| Data | PostgreSQL 16 with pgvector, full-text indexes, uploaded files on disk |
| AI | Ollama: `llama3.2:1b` (default chat) or any installed model, `nomic-embed-text` for embeddings |
| Email | Any SMTP server; Mailpit in local development |
| Delivery | Docker Compose, GitHub Actions, images published to GHCR |

## Architecture

```mermaid
flowchart LR
    Browser["Browser"] --> Frontend["Next.js frontend<br/>:8080"]
    Frontend -->|"/api/v1 rewrite"| API["FastAPI backend<br/>:3000"]
    API --> DB[("PostgreSQL + pgvector<br/>notes, documents, chats,<br/>links, embeddings")]
    API --> Files[("Uploaded files")]
    API -->|"chat + embeddings"| Ollama["Ollama<br/>(optional)"]
    API -->|"verification codes"| SMTP["SMTP / Mailpit"]
    API -->|"appdata snapshots"| Drive["Google Drive<br/>(optional)"]
```

The browser only talks to the Next.js app, which forwards API calls to FastAPI. FastAPI enforces authentication, CSRF and account ownership before touching any data. Alembic applies migrations before the API starts. Uploads are stored and acknowledged immediately; extraction, embedding and summaries then run as background tasks, with `documents.status` as the durable record so interrupted work resumes after a restart. Without Ollama, notes, documents, the graph and full-text search keep working; semantic search, summaries and chat switch on when models are available.

The full component diagram and design notes are in [.docs/architecture.md](.docs/architecture.md).

## Quick start

**Requirements:** Docker Engine or Docker Desktop with Compose, and Git.

```bash
git clone https://github.com/itxkarthik/cognolith.git
cd cognolith
cp .env.example .env          # set POSTGRES_PASSWORD and SECRET_KEY
docker compose --profile ai up --build -d
```

The `ai` profile also starts Ollama and downloads `llama3.2:1b` and `nomic-embed-text` on first run (follow it with `docker compose logs -f ollama-models`). Leave the profile out to run without local AI.

| Service | URL |
| --- | --- |
| Application | <http://localhost:8080> |
| API docs (Swagger) | <http://localhost:3000/docs> |
| API docs (ReDoc) | <http://localhost:3000/redoc> |
| Readiness check | <http://localhost:3000/health/ready> |
| Development inbox (Mailpit) | <http://localhost:8025> |

Create an account at <http://localhost:8080>; the verification code arrives in Mailpit.

> [!NOTE]
> The API docs are served by the backend on port `3000`; `http://localhost:8080/docs` returns `404` by design. The development Compose file binds the backend, PostgreSQL, Mailpit and Ollama to `127.0.0.1` only, because they use default credentials or have no authentication. Only the frontend is reachable from other machines.

Useful commands:

```bash
docker compose ps        # service health
docker compose down      # stop; data stays in the postgres_data volume
```

## Configuration

| File | Use it for |
| --- | --- |
| `.env.example` → `.env` | Docker Compose (the default) |
| `.env.docker.example` → `.env.docker` | An explicit Compose env file: `docker compose --env-file .env.docker ...` |
| `backend/.env.example` → `backend/.env` | Running the backend outside Docker |
| `.env.production.example` → `.env.production` | Production deployments ([guide](.docs/deployment.md)) |

<details>
<summary><b>Main settings</b></summary>

| Variable | Purpose |
| --- | --- |
| `POSTGRES_USER` | PostgreSQL user |
| `POSTGRES_PASSWORD` | PostgreSQL password |
| `POSTGRES_DB` | Database name |
| `SECRET_KEY` | Token-signing secret; required in every environment except `local` |
| `FRONTEND_HOST` | Allowed frontend origin |
| `SMTP_HOST` | SMTP server used for verification emails |
| `SMTP_PORT` | SMTP server port (`1025` for local Mailpit) |
| `SMTP_USER` | SMTP username; for Gmail this is the sending Gmail address |
| `SMTP_PASSWORD` | SMTP password; for Gmail this is a Google app password |
| `EMAILS_FROM_EMAIL` | Sender address for verification emails |
| `GOOGLE_DRIVE_CLIENT_ID` | Google OAuth Web client ID; leave blank to disable Drive backups |
| `GOOGLE_DRIVE_CLIENT_SECRET` | Google OAuth Web client secret |
| `GOOGLE_DRIVE_REDIRECT_URI` | Exact backend OAuth callback registered with Google |
| `GOOGLE_DRIVE_TOKEN_ENCRYPTION_KEY` | Fernet key used to encrypt stored Google refresh tokens |
| `OLLAMA_BASE_URL` | Optional Ollama endpoint |
| `EMBEDDING_DIMENSIONS` | Vector size of the embedding tables; must match the embedding model (768 for `nomic-embed-text`) |
| `DOCUMENT_PROCESSING_CONCURRENCY` | Uploads processed at once in the background (default `2`) |
| `LOGIN_RATE_LIMIT` | Sign-in attempts allowed per client IP (default `5/minute`) |
| `LOGIN_EMAIL_RATE_LIMIT` | Sign-in attempts allowed per account across all IPs (default `10/15minutes`) |
| `FORWARDED_ALLOW_IPS` | Proxies trusted to report the client IP in `X-Forwarded-For`; Compose sets the frontend container's fixed address |
| `NEXT_PUBLIC_API_URL` | Browser API base URL for standard requests |
| `NEXT_PUBLIC_STREAM_API_URL` | SSE-capable public backend URL; local Docker uses `http://localhost:3000/api/v1`, production streams through the frontend's `/api/v1` rewrite |

</details>

Local Docker uses Mailpit, so verification emails never leave the machine. Production deployments must provide a real SMTP host and sender address.

## Development

Docker Compose is the easiest way to work across the full stack. To run the apps directly, start PostgreSQL with pgvector (for example the Compose `db` service), then:

```bash
pnpm install                                   # frontend dependencies (pnpm workspace)
python -m pip install -r requirements.txt -r requirements-dev.txt

cp backend/.env.example backend/.env           # point it at your database
cd backend && python run.py                    # API on :3000, applies migrations first
pnpm --dir frontend dev                        # app on :8080, in another terminal
```

Schema changes go through Alembic; see [.docs/database-migrations.md](.docs/database-migrations.md).

## Testing

| Suite | Command |
| --- | --- |
| Frontend unit tests | `pnpm --dir frontend test` |
| Frontend lint and types | `pnpm --dir frontend lint` and `pnpm --dir frontend type-check` |
| Backend tests | `python -m pytest -q tests` (from `backend/`; needs PostgreSQL with pgvector, see below) |
| Backend lint and types | `ruff check backend` and `basedpyright backend` (from the repository root) |
| End-to-end (Playwright) | `scripts/e2e-stack.sh up`, then `pnpm --dir frontend run test:e2e` |

The backend tests create a scratch database, `knowledge_assistant_test`, on any PostgreSQL server with the pgvector extension, selected through the `POSTGRES_*` variables. A throwaway container is the quickest route:

```bash
docker run -d --rm --name cognolith-test-pg -p 127.0.0.1:55432:5432 -e POSTGRES_PASSWORD=cognolith-test pgvector/pgvector:pg16
cd backend
POSTGRES_HOST=127.0.0.1 POSTGRES_PORT=55432 POSTGRES_PASSWORD=cognolith-test python -m pytest -q tests
docker rm -f cognolith-test-pg
```

CI runs the same suite on Linux. A few backup tests rely on POSIX file semantics (replacing open files, creating symlinks) and fail when run natively on Windows; run them in the backend image instead.

For end-to-end tests, install the browsers once with `pnpm --dir frontend run test:e2e:install`, then start the stack with `scripts/e2e-stack.sh up`. It builds the images, pulls the Ollama models and waits until the app can answer. Run the suite, and finish with `scripts/e2e-stack.sh down`. CI uses the same script; see [.docs/ci.md](.docs/ci.md).

## Project structure

```text
.
├── backend/
│   ├── app/
│   │   ├── api/routes/      FastAPI routes (auth, notes, documents, chat, search, backups, trash)
│   │   ├── services/        Application services: ingestion, retrieval, chat, graph, backups
│   │   ├── ai/              Chunking, embeddings, model client, grounding and summaries
│   │   ├── models/          SQLModel tables
│   │   ├── schemas/         Request and response models
│   │   └── core/            Settings, security, CSRF, database
│   ├── alembic/             Database migrations
│   ├── scripts/             Admin scripts: reindex embeddings, set a user's model, RAG evaluation
│   └── tests/               pytest suite
├── frontend/
│   ├── app/                 Next.js routes (auth, dashboard pages)
│   ├── components/          UI and feature components
│   ├── lib/                 API clients, hooks and utilities
│   ├── store/               Zustand stores
│   └── e2e/                 Playwright tests
├── deploy/proxy/            nginx and Caddy examples for streaming chat
├── scripts/release/         Smoke tests, database backup and restore
├── .docs/                   Guides and README images
└── docker-compose*.yml      Development and production stacks
```

## Documentation

| Guide | What it covers |
| --- | --- |
| [Architecture](.docs/architecture.md) | Full component diagram, request flow, background processing, notes and graph links |
| [Local AI](.docs/local-ai.md) | Ollama setup, changing chat and embedding models, how search and chat answer |
| [Google Drive backups](.docs/google-drive-backups.md) | OAuth setup, what a snapshot contains, schedule, restore, troubleshooting |
| [Database migrations](.docs/database-migrations.md) | Applying, creating and rolling back Alembic migrations |
| [Self-hosted deployment](.docs/deployment.md) | Production Compose, smoke checks, scaling, backups, releases |
| [Continuous integration](.docs/ci.md) | Quality, end-to-end and release workflows |

## Contributing

Issues and pull requests are welcome. Keep pull requests focused, describe how you verified the change, and call out any environment or schema changes. Use commit messages that describe behavior rather than implementation detail. Before opening one, run the frontend and backend checks from [Testing](#testing); CI runs the same checks on every pull request.

Use [GitHub Issues](https://github.com/itxkarthik/cognolith/issues) for bug reports, support questions and feature requests.

## License

[MIT](LICENSE) © 2026 Karthik Das
